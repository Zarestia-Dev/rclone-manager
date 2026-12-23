package main

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/rclone/rclone/cmd/bisync"
	"github.com/rclone/rclone/fs/rc"
)

func TestVfsEndpointsRegistration(t *testing.T) {
	endpoints := []string{
		"vfs/stream/list",
		"vfs/stream/stat",
		"vfs/stream/open",
		"vfs/stream/close",
		"vfs/stream/forget",
		"vfs/stream/busy",
	}

	for _, ep := range endpoints {
		if rc.Calls.Get(ep) == nil {
			t.Errorf("expected %s to be registered in rc.Calls", ep)
		}
	}
}

func TestVfsStreamOpenReadWriteClose(t *testing.T) {
	tmpDir := t.TempDir()
	filePath := "test_stream_file.txt"
	content := "Hello VFS Streaming SAF Bridge!\nTesting range reads and writes."

	// 1. Open file for writing
	openWriteRes, err := rcVfsOpen(context.Background(), rc.Params{
		"fs":     tmpDir,
		"remote": filePath,
		"mode":   "w",
	})
	if err != nil {
		t.Fatalf("rcVfsOpen write failed: %v", err)
	}

	handleID, ok := openWriteRes["handle_id"].(int64)
	if !ok || handleID <= 0 {
		t.Fatalf("expected valid handle_id, got %v", openWriteRes["handle_id"])
	}

	// 2. Write content
	data := []byte(content)
	if n := RcloneVfsWrite(handleID, 0, int32(len(data)), &data[0]); int(n) != len(data) {
		t.Fatalf("expected %d bytes written, got %d", len(data), n)
	}

	// 3. Close write handle
	closeWriteRes, err := rcVfsClose(context.Background(), rc.Params{
		"handle_id": handleID,
	})
	if err != nil || closeWriteRes["success"] != true {
		t.Fatalf("rcVfsClose write handle failed: %v", err)
	}

	// 4. Open file for reading
	openReadRes, err := rcVfsOpen(context.Background(), rc.Params{
		"fs":     tmpDir,
		"remote": filePath,
		"mode":   "r",
	})
	if err != nil {
		t.Fatalf("rcVfsOpen read failed: %v", err)
	}

	readHandleID, ok := openReadRes["handle_id"].(int64)
	if !ok || readHandleID <= 0 {
		t.Fatalf("expected valid read handle_id, got %v", openReadRes["handle_id"])
	}

	size, _ := openReadRes["size"].(int64)
	if size != int64(len(content)) {
		t.Errorf("expected size %d, got %d", len(content), size)
	}

	// 5. Read chunk from offset 0
	got := make([]byte, len(content))
	if n := RcloneVfsRead(readHandleID, 0, int32(len(got)), &got[0]); int(n) != len(got) {
		t.Fatalf("expected %d bytes read, got %d", len(got), n)
	}
	if string(got) != content {
		t.Errorf("expected read content %q, got %q", content, got)
	}

	// 6. Close read handle
	closeReadRes, err := rcVfsClose(context.Background(), rc.Params{
		"handle_id": readHandleID,
	})
	if err != nil || closeReadRes["success"] != true {
		t.Fatalf("rcVfsClose read handle failed: %v", err)
	}
}

func TestVfsStreamListAndStat(t *testing.T) {
	tmpDir := t.TempDir()
	_ = os.WriteFile(tmpDir+"/sample1.txt", []byte("sample file 1"), 0644)
	_ = os.WriteFile(tmpDir+"/sample2.txt", []byte("sample file 22"), 0644)

	// 1. Stat file
	statRes, err := rcVfsStat(context.Background(), rc.Params{
		"fs":     tmpDir,
		"remote": "sample1.txt",
	})
	if err != nil {
		t.Fatalf("rcVfsStat failed: %v", err)
	}

	item, ok := statRes["item"].(rc.Params)
	if !ok {
		t.Fatalf("expected item in stat result")
	}
	if item["Name"] != "sample1.txt" {
		t.Errorf("expected Name 'sample1.txt', got %v", item["Name"])
	}

	// 2. List directory
	listRes, err := rcVfsList(context.Background(), rc.Params{
		"fs":     tmpDir,
		"remote": "",
	})
	if err != nil {
		t.Fatalf("rcVfsList failed: %v", err)
	}

	list, ok := listRes["list"].([]rc.Params)
	if !ok || len(list) < 2 {
		t.Fatalf("expected at least 2 entries in list, got %v", listRes)
	}
}

// Names are checked and files changed through rclone calls on the remote, so the VFS has to be
// told, or a new folder does not exist for it and a renamed one still does.
func TestVfsStreamForgetShowsChangesOfTheRemote(t *testing.T) {
	tmpDir := t.TempDir()
	stat := func() error {
		_, err := rcVfsStat(context.Background(), rc.Params{"fs": tmpDir, "remote": "sub/new"})
		return err
	}
	if err := os.Mkdir(filepath.Join(tmpDir, "sub"), 0o755); err != nil {
		t.Fatal(err)
	}
	if stat() == nil {
		t.Fatal("folder exists before it was created")
	}
	if err := os.Mkdir(filepath.Join(tmpDir, "sub", "new"), 0o755); err != nil {
		t.Fatal(err)
	}
	if stat() == nil {
		t.Fatal("the VFS saw the change by itself, so this test proves nothing")
	}
	forget := func() {
		t.Helper()
		if _, err := rcVfsForget(context.Background(), rc.Params{"fs": tmpDir, "remote": "sub"}); err != nil {
			t.Fatal(err)
		}
	}
	forget()
	if err := stat(); err != nil {
		t.Fatalf("new folder is not visible: %v", err)
	}
	if err := os.Remove(filepath.Join(tmpDir, "sub", "new")); err != nil {
		t.Fatal(err)
	}
	forget()
	if stat() == nil {
		t.Fatal("removed folder is still visible")
	}
}

func TestVfsMountUnmount(t *testing.T) {
	tmpDir := t.TempDir()

	// 1. Mount VFS with vfsOpt
	mountRes, err := rcVfsMount(context.Background(), rc.Params{
		"fs": tmpDir,
		"vfsOpt": map[string]interface{}{
			"DirCacheTime": "10m",
			"PollInterval": "1m",
		},
	})
	if err != nil {
		t.Fatalf("rcVfsMount failed: %v", err)
	}
	if mountRes["fs"] != tmpDir {
		t.Errorf("expected fs %q, got %v", tmpDir, mountRes["fs"])
	}

	v, err := getOrCreateVFS(tmpDir)
	if err != nil {
		t.Fatalf("getOrCreateVFS failed: %v", err)
	}
	if v.Opt.DirCacheTime.String() != "10m0s" {
		t.Errorf("expected DirCacheTime '10m0s', got %v", v.Opt.DirCacheTime.String())
	}
	if v.Opt.PollInterval != 0 {
		t.Errorf("expected no background polling, got PollInterval %v", v.Opt.PollInterval)
	}

	// 2. Test unmount drops VFS
	unmountRes, err := rcVfsUnmount(context.Background(), rc.Params{
		"fs": tmpDir,
	})
	if err != nil || unmountRes["success"] != true {
		t.Fatalf("rcVfsUnmount failed: %v", err)
	}

	vfsMutex.Lock()
	inst, _ := findMatchingVFS(tmpDir)
	vfsMutex.Unlock()
	if inst != nil {
		t.Errorf("expected VFS instance to be dropped after unmount, but still found")
	}
}

func TestStreamHandlersReportCreatedVFSOnce(t *testing.T) {
	tmpDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(tmpDir, "a.txt"), []byte("a"), 0o644); err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	unmount := func() {
		if _, err := rcVfsUnmount(ctx, rc.Params{"fs": tmpDir}); err != nil {
			t.Fatalf("rcVfsUnmount failed: %v", err)
		}
	}
	defer unmount()

	v, err := getOrCreateVFS(tmpDir)
	if err != nil {
		t.Fatalf("getOrCreateVFS failed: %v", err)
	}
	again, err := getOrCreateVFS(tmpDir)
	if err != nil || again != v {
		t.Fatalf("second getOrCreateVFS should return the same instance, got %v, %v", again, err)
	}

	// A call that fails after the instance was created must not use up the report.
	if _, err := rcVfsStat(ctx, rc.Params{"fs": tmpDir, "remote": "missing.txt"}); err == nil {
		t.Fatal("stat of a missing file should fail")
	}
	res, err := rcVfsStat(ctx, rc.Params{"fs": tmpDir, "remote": "a.txt"})
	if err != nil {
		t.Fatalf("rcVfsStat failed: %v", err)
	}
	if res["created_vfs"] != true {
		t.Errorf("first successful answer should report created_vfs=true, got %v", res["created_vfs"])
	}
	res, err = rcVfsList(ctx, rc.Params{"fs": tmpDir, "remote": ""})
	if err != nil {
		t.Fatalf("rcVfsList failed: %v", err)
	}
	if res["created_vfs"] != false {
		t.Errorf("later answers should report created_vfs=false, got %v", res["created_vfs"])
	}

	// An instance made again after an unmount is reported again, by whichever handler answers.
	unmount()
	res, err = rcVfsList(ctx, rc.Params{"fs": tmpDir, "remote": ""})
	if err != nil {
		t.Fatalf("rcVfsList after unmount failed: %v", err)
	}
	if res["created_vfs"] != true {
		t.Errorf("list after unmount should report created_vfs=true, got %v", res["created_vfs"])
	}

	// An unmount drops a report nobody received.
	unmount()
	if _, err := rcVfsStat(ctx, rc.Params{"fs": tmpDir, "remote": "missing.txt"}); err == nil {
		t.Fatal("stat of a missing file should fail")
	}
	unmount()
	vfsMutex.Lock()
	pending := len(vfsUnannounced)
	vfsMutex.Unlock()
	if pending != 0 {
		t.Errorf("unmount should forget unreported instances, %d left", pending)
	}
}

func TestSetCacheDirAndWildcardUnmount(t *testing.T) {
	tmpDir := t.TempDir()
	cacheDir := t.TempDir()

	// 1. Set cache directory via rc
	setRes, err := rcSetCacheDir(context.Background(), rc.Params{
		"path": cacheDir,
	})
	if err != nil || setRes["success"] != true {
		t.Fatalf("rcSetCacheDir failed: %v", err)
	}

	expectedWorkdir := filepath.Join(cacheDir, "rclone", "bisync")
	if bisync.DefaultWorkdir != expectedWorkdir {
		t.Errorf("expected bisync.DefaultWorkdir %q, got %q", expectedWorkdir, bisync.DefaultWorkdir)
	}

	// 2. Mount two directories
	dir1 := tmpDir + "/dir1"
	dir2 := tmpDir + "/dir2"
	_ = os.MkdirAll(dir1, 0755)
	_ = os.MkdirAll(dir2, 0755)

	_, err = rcVfsMount(context.Background(), rc.Params{"fs": dir1})
	if err != nil {
		t.Fatalf("mount dir1 failed: %v", err)
	}
	_, err = rcVfsMount(context.Background(), rc.Params{"fs": dir2})
	if err != nil {
		t.Fatalf("mount dir2 failed: %v", err)
	}

	// 3. Wildcard unmount drops all
	unmountAllRes, err := rcVfsUnmount(context.Background(), rc.Params{"fs": "*"})
	if err != nil || unmountAllRes["success"] != true {
		t.Fatalf("rcVfsUnmount wildcard failed: %v", err)
	}

	vfsMutex.Lock()
	remaining := len(vfsInstances)
	vfsMutex.Unlock()
	if remaining != 0 {
		t.Errorf("expected 0 active VFS instances after wildcard unmount, got %d", remaining)
	}
}

func TestVfsFindMatchingHierarchy(t *testing.T) {
	tmpDir := t.TempDir()
	subDir := tmpDir + "/subfolder"
	_ = os.MkdirAll(subDir, 0755)

	_, err := rcVfsMount(context.Background(), rc.Params{"fs": tmpDir})
	if err != nil {
		t.Fatalf("mount root failed: %v", err)
	}

	_, err = rcVfsMount(context.Background(), rc.Params{"fs": subDir})
	if err != nil {
		t.Fatalf("mount sub failed: %v", err)
	}

	// Lookup subDir should match subDir exactly, not root tmpDir
	vfsMutex.Lock()
	subVFS, subKey := findMatchingVFS(subDir)
	rootVFS, rootKey := findMatchingVFS(tmpDir)
	vfsMutex.Unlock()

	if subVFS == nil || subKey != subDir {
		t.Errorf("expected exact match for subDir %q, got key %q", subDir, subKey)
	}
	if rootVFS == nil || rootKey != tmpDir {
		t.Errorf("expected exact match for root tmpDir %q, got key %q", tmpDir, rootKey)
	}
	if subVFS == rootVFS {
		t.Errorf("expected different VFS instances for root and subDir")
	}

	// Clean up
	_, _ = rcVfsUnmount(context.Background(), rc.Params{"fs": "*"})
}

func TestBisyncWorkdirWrapper(t *testing.T) {
	cacheDir := t.TempDir()
	_, err := rcSetCacheDir(context.Background(), rc.Params{
		"path": cacheDir,
	})
	if err != nil {
		t.Fatalf("rcSetCacheDir failed: %v", err)
	}

	expectedWorkdir := filepath.Join(cacheDir, "rclone", "bisync")
	if bisync.DefaultWorkdir != expectedWorkdir {
		t.Errorf("expected bisync.DefaultWorkdir %q, got %q", expectedWorkdir, bisync.DefaultWorkdir)
	}

	call := rc.Calls.Get("sync/bisync")
	if call == nil {
		t.Fatal("expected sync/bisync call to be registered in rc")
	}

	// A saved default under /data/local/tmp and a missing workdir both move to the cache.
	for _, in := range []rc.Params{{"workdir": "/data/local/tmp/rclone/bisync"}, {}} {
		fixBisyncWorkdir(in)
		if in["workdir"] != expectedWorkdir {
			t.Errorf("expected workdir %q, got %v", expectedWorkdir, in["workdir"])
		}
	}

	// A workdir the user chose stays.
	chosen := rc.Params{"workdir": "/storage/emulated/0/bisync"}
	fixBisyncWorkdir(chosen)
	if chosen["workdir"] != "/storage/emulated/0/bisync" {
		t.Errorf("expected the chosen workdir to stay, got %v", chosen["workdir"])
	}
}

func TestVfsOpenFlags(t *testing.T) {
	cases := map[string]int{
		"":    os.O_RDONLY,
		"r":   os.O_RDONLY,
		"w":   os.O_RDWR | os.O_CREATE,
		"rw":  os.O_RDWR | os.O_CREATE,
		"wa":  os.O_RDWR | os.O_CREATE,
		"wt":  os.O_RDWR | os.O_CREATE | os.O_TRUNC,
		"rwt": os.O_RDWR | os.O_CREATE | os.O_TRUNC,
	}
	for mode, want := range cases {
		if got := vfsOpenFlags(mode); got != want {
			t.Errorf("vfsOpenFlags(%q) = %#x, want %#x", mode, got, want)
		}
	}
}

func TestVfsStreamTruncatingOverwriteDropsOldTail(t *testing.T) {
	tmpDir := t.TempDir()
	write := func(mode, content string) {
		t.Helper()
		res, err := rcVfsOpen(context.Background(), rc.Params{"fs": tmpDir, "remote": "doc.txt", "mode": mode})
		if err != nil {
			t.Fatalf("open %q: %v", mode, err)
		}
		handleID := res["handle_id"].(int64)
		data := []byte(content)
		if n := RcloneVfsWrite(handleID, 0, int32(len(data)), &data[0]); int(n) != len(data) {
			t.Fatalf("write %q: %d bytes written", mode, n)
		}
		if _, err := rcVfsClose(context.Background(), rc.Params{"handle_id": handleID}); err != nil {
			t.Fatalf("close %q: %v", mode, err)
		}
	}

	write("rw", "a much longer original text")
	write("rwt", "short")

	var got []byte
	deadline := time.Now().Add(15 * time.Second) // past the VFS write-back delay
	for {
		got, _ = os.ReadFile(filepath.Join(tmpDir, "doc.txt"))
		if string(got) == "short" || time.Now().After(deadline) {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	if string(got) != "short" {
		t.Fatalf("expected truncated content %q, got %q", "short", got)
	}
}

func TestVfsStreamListSeesRemoteChangesWithoutPolling(t *testing.T) {
	tmpDir := t.TempDir()
	if err := os.Mkdir(filepath.Join(tmpDir, "sub"), 0o755); err != nil {
		t.Fatal(err)
	}
	names := func(dir string) map[string]bool {
		t.Helper()
		res, err := rcVfsList(context.Background(), rc.Params{"fs": tmpDir, "remote": dir})
		if err != nil {
			t.Fatalf("list %q: %v", dir, err)
		}
		found := map[string]bool{}
		list, _ := res["list"].([]rc.Params)
		for _, item := range list {
			found[item["Name"].(string)] = true
		}
		return found
	}

	if names("")["root.txt"] || names("sub")["inner.txt"] {
		t.Fatal("files exist before they were created")
	}
	v, err := getOrCreateVFS(tmpDir)
	if err != nil {
		t.Fatal(err)
	}
	if v.Opt.PollInterval != 0 {
		t.Fatalf("SAF VFS polls the remote every %v", v.Opt.PollInterval)
	}

	// Written behind the VFS's back, as another device would change the remote.
	for _, file := range []string{"root.txt", filepath.Join("sub", "inner.txt")} {
		if err := os.WriteFile(filepath.Join(tmpDir, file), []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
	}

	if !names("")["root.txt"] {
		t.Error("root listing is stale")
	}
	if !names("sub")["inner.txt"] {
		t.Error("subdirectory listing is stale")
	}
}

func vfsBusy(t *testing.T) bool {
	t.Helper()
	res, err := rcVfsBusy(context.Background(), rc.Params{})
	if err != nil {
		t.Fatalf("rcVfsBusy failed: %v", err)
	}
	busy, ok := res["busy"].(bool)
	if !ok {
		t.Fatalf("expected a bool busy flag, got %v", res["busy"])
	}
	return busy
}

func TestVfsBusyUntilWriteBackUploaded(t *testing.T) {
	tmpDir := t.TempDir()
	openRes, err := rcVfsOpen(context.Background(), rc.Params{
		"fs":     tmpDir,
		"remote": "pending_upload.txt",
		"mode":   "w",
	})
	if err != nil {
		t.Fatalf("rcVfsOpen write failed: %v", err)
	}
	handleID := openRes["handle_id"].(int64)
	data := []byte("uploaded after close")
	if n := RcloneVfsWrite(handleID, 0, int32(len(data)), &data[0]); int(n) != len(data) {
		t.Fatalf("%d bytes written", n)
	}
	if _, err := rcVfsClose(context.Background(), rc.Params{"handle_id": handleID}); err != nil {
		t.Fatalf("rcVfsClose failed: %v", err)
	}

	// The write-back delay holds the closed file in the queue.
	if !vfsBusy(t) {
		t.Fatal("expected the VFS to be busy with the closed file")
	}

	deadline := time.Now().Add(30 * time.Second)
	for vfsBusy(t) {
		if time.Now().After(deadline) {
			t.Fatal("uploads still pending after 30 seconds")
		}
		time.Sleep(200 * time.Millisecond)
	}
	if _, err := os.Stat(filepath.Join(tmpDir, "pending_upload.txt")); err != nil {
		t.Fatalf("expected the file to be uploaded: %v", err)
	}
}

func TestVfsUnmountKeepsPendingUploadForNextMount(t *testing.T) {
	tmpDir := t.TempDir()
	target := filepath.Join(tmpDir, "pending.txt")
	openRes, err := rcVfsOpen(context.Background(), rc.Params{
		"fs":     tmpDir,
		"remote": "pending.txt",
		"mode":   "w",
	})
	if err != nil {
		t.Fatalf("rcVfsOpen write failed: %v", err)
	}
	handleID := openRes["handle_id"].(int64)
	data := []byte("written before unmount")
	if n := RcloneVfsWrite(handleID, 0, int32(len(data)), &data[0]); int(n) != len(data) {
		t.Fatalf("%d bytes written", n)
	}
	if _, err := rcVfsClose(context.Background(), rc.Params{"handle_id": handleID}); err != nil {
		t.Fatalf("rcVfsClose failed: %v", err)
	}
	// Unmounted within the write-back delay: nothing has reached the remote yet.
	if _, err := rcVfsUnmount(context.Background(), rc.Params{"fs": tmpDir}); err != nil {
		t.Fatalf("rcVfsUnmount failed: %v", err)
	}

	// The next VFS of the remote reloads the cache and uploads what is left in it.
	if _, err := rcVfsList(context.Background(), rc.Params{"fs": tmpDir, "remote": ""}); err != nil {
		t.Fatalf("rcVfsList failed: %v", err)
	}
	deadline := time.Now().Add(30 * time.Second)
	for {
		got, _ := os.ReadFile(target)
		if string(got) == string(data) {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("pending upload was lost, remote holds %q", got)
		}
		time.Sleep(200 * time.Millisecond)
	}
}
