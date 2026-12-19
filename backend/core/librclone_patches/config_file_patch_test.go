package main

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"

	_ "github.com/rclone/rclone/backend/alias"
	"github.com/rclone/rclone/fs/cache"
	"github.com/rclone/rclone/fs/config"
	"github.com/rclone/rclone/fs/config/configfile"
	"github.com/rclone/rclone/fs/rc"
	"github.com/rclone/rclone/fs/rc/jobs"
)

func useConfigFile(t *testing.T, path string) {
	t.Helper()
	if _, err := rcUseConfigFile(context.Background(), rc.Params{"path": path}); err != nil {
		t.Fatal(err)
	}
}

func TestUseConfigFileForgetsTheRemotesOfTheOldFile(t *testing.T) {
	dir := t.TempDir()
	old := filepath.Join(dir, "old.conf")
	same := filepath.Join(dir, "same.conf")
	missing := filepath.Join(dir, "missing.conf")
	// Same size and time: rclone's own change check cannot tell them apart.
	if err := os.WriteFile(old, []byte("[aaa]\ntype = local\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(same, []byte("[bbb]\ntype = local\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	stamp := time.Now().Add(-time.Hour)
	for _, path := range []string{old, same} {
		if err := os.Chtimes(path, stamp, stamp); err != nil {
			t.Fatal(err)
		}
	}

	if err := config.SetConfigPath(old); err != nil {
		t.Fatal(err)
	}
	configfile.Install()
	if got := config.GetRemoteNames(); !reflect.DeepEqual(got, []string{"aaa"}) {
		t.Fatalf("old file: got %v", got)
	}

	useConfigFile(t, same)
	if got := config.GetRemoteNames(); !reflect.DeepEqual(got, []string{"bbb"}) {
		t.Errorf("same time and size: got %v", got)
	}
	useConfigFile(t, missing)
	if got := config.GetRemoteNames(); len(got) != 0 {
		t.Errorf("missing file: got %v", got)
	}
	if config.GetConfigPath() != missing {
		t.Errorf("path: got %q", config.GetConfigPath())
	}
}

func TestUseConfigFileReopensCachedRemoteAndVFS(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	oldRoot, newRoot := t.TempDir(), t.TempDir()
	oldPath, newPath := filepath.Join(dir, "old.conf"), filepath.Join(dir, "new.conf")
	for path, root := range map[string]string{oldPath: oldRoot, newPath: newRoot} {
		if err := os.WriteFile(path, []byte("[example]\ntype = alias\nremote = "+root+"\n"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := rcSetCacheDir(ctx, rc.Params{"path": dir}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(dropAllVFS)
	t.Cleanup(cache.Clear)
	for _, pair := range [][2]string{{oldPath, oldRoot}, {newPath, newRoot}} {
		useConfigFile(t, pair[0])
		f, err := cache.Get(ctx, "example:")
		if err != nil {
			t.Fatal(err)
		}
		if f.Root() != pair[1] {
			t.Errorf("cached remote after loading %s: got %q, want %q", pair[0], f.Root(), pair[1])
		}
		instance, err := getOrCreateVFS("example:")
		if err != nil {
			t.Fatal(err)
		}
		if instance.Fs().Root() != pair[1] {
			t.Errorf("SAF VFS after loading %s: got %q, want %q", pair[0], instance.Fs().Root(), pair[1])
		}
	}
}

func TestUseConfigFileReloadReplacesRemotesOfTheSameFile(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	oldRoot, newRoot := t.TempDir(), t.TempDir()
	path := filepath.Join(dir, "rclone.conf")
	write := func(root string) {
		t.Helper()
		if err := os.WriteFile(path, []byte("[example]\ntype = alias\nremote = "+root+"\n"), 0o600); err != nil {
			t.Fatal(err)
		}
		// The same size and time as before: rclone's own change check cannot see the new file.
		stamp := time.Now().Add(-time.Hour).Truncate(time.Second)
		if err := os.Chtimes(path, stamp, stamp); err != nil {
			t.Fatal(err)
		}
	}
	root := func() (string, string) {
		t.Helper()
		f, err := cache.Get(ctx, "example:")
		if err != nil {
			t.Fatal(err)
		}
		instance, err := getOrCreateVFS("example:")
		if err != nil {
			t.Fatal(err)
		}
		return f.Root(), instance.Fs().Root()
	}
	if _, err := rcSetCacheDir(ctx, rc.Params{"path": dir}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(dropAllVFS)
	t.Cleanup(cache.Clear)
	write(oldRoot)
	useConfigFile(t, path)
	if fsRoot, vfsRoot := root(); fsRoot != oldRoot || vfsRoot != oldRoot {
		t.Fatalf("before the restore: fs %q, VFS %q, want %q", fsRoot, vfsRoot, oldRoot)
	}

	write(newRoot)
	if out, err := rcUseConfigFile(ctx, rc.Params{"path": path}); err != nil || out["changed"] != false {
		t.Fatalf("without reload: %v, %v", out, err)
	}
	if _, err := rcUseConfigFile(ctx, rc.Params{"reload": true}); err != nil {
		t.Fatal(err)
	}
	if fsRoot, vfsRoot := root(); fsRoot != newRoot || vfsRoot != newRoot {
		t.Errorf("after reload: fs %q, VFS %q, want %q", fsRoot, vfsRoot, newRoot)
	}
	if config.GetConfigPath() != path {
		t.Errorf("path: got %q", config.GetConfigPath())
	}
}

func TestUseConfigFileDoesNotEncryptAPlainFileWithThePreviousKey(t *testing.T) {
	t.Cleanup(config.ClearConfigPassword)
	dir := t.TempDir()
	oldPath, plainPath := filepath.Join(dir, "old.conf"), filepath.Join(dir, "plain.conf")
	useConfigFile(t, oldPath)
	if err := config.SetConfigPassword("previous config test password"); err != nil {
		t.Fatal(err)
	}
	if err := config.LoadedData().Save(); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(plainPath, []byte("[plain]\ntype = local\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	useConfigFile(t, plainPath)
	if err := config.LoadedData().Save(); err != nil {
		t.Fatal(err)
	}
	contents, err := os.ReadFile(plainPath)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Contains(contents, []byte("[plain]")) {
		t.Fatal("the new config should still be plaintext")
	}
}

func TestUseConfigFileKeepsOldMountWhileSAFIsWriting(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	oldPath := filepath.Join(dir, "old.conf")
	useConfigFile(t, oldPath)
	if _, err := rcSetCacheDir(ctx, rc.Params{"path": dir}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(dropAllVFS)
	if _, err := rcVfsOpen(ctx, rc.Params{"fs": t.TempDir(), "remote": "pending.txt", "mode": "w"}); err != nil {
		t.Fatal(err)
	}
	if _, err := rcUseConfigFile(ctx, rc.Params{"path": filepath.Join(dir, "next.conf")}); err == nil {
		t.Fatal("the switch succeeded with a SAF write handle still open")
	}
	if config.GetConfigPath() != oldPath || !safVFSBusy() {
		t.Fatal("the refused switch should keep the config path and the open handle")
	}
}

func TestUseConfigFileWaitsForRunningJobs(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	oldPath, newPath := filepath.Join(dir, "old.conf"), filepath.Join(dir, "new.conf")
	useConfigFile(t, oldPath)
	release, finished := make(chan struct{}), make(chan struct{})
	job, _, err := jobs.NewJob(ctx, func(context.Context, rc.Params) (rc.Params, error) {
		<-release
		return nil, nil
	}, rc.Params{"_async": true})
	if err != nil {
		t.Fatal(err)
	}
	job.OnFinish(func() { close(finished) })
	_, switchErr := rcUseConfigFile(ctx, rc.Params{"path": newPath})
	close(release)
	<-finished
	if switchErr == nil || config.GetConfigPath() != oldPath {
		t.Fatal("the switch should preserve the old config while work is running")
	}
	useConfigFile(t, newPath)
}

func TestCheckConfigFileReadsAFileWithoutUsingIt(t *testing.T) {
	inUse := filepath.Join(t.TempDir(), "rclone.conf")
	if err := os.WriteFile(inUse, []byte("[current]\ntype = local\n"), 0600); err != nil {
		t.Fatal(err)
	}
	useConfigFile(t, inUse)

	other := filepath.Join(t.TempDir(), "other.conf")
	if err := os.WriteFile(other, []byte("# note\n[new]\ntype = alias\nremote = /tmp\n"), 0600); err != nil {
		t.Fatal(err)
	}
	out, err := rcCheckConfigFile(context.Background(), rc.Params{"path": other})
	if err != nil {
		t.Fatal(err)
	}
	want := rc.Params{"new": rc.Params{"type": "alias", "remote": "/tmp"}}
	if !reflect.DeepEqual(out, want) {
		t.Fatalf("got %v, want %v", out, want)
	}
	if got := config.DumpRcBlob(); !reflect.DeepEqual(got, rc.Params{"current": rc.Params{"type": "local"}}) {
		t.Fatalf("the config in use changed: %v", got)
	}
}

func TestCheckConfigFilePrefersTheEnvironmentLikeConfigDump(t *testing.T) {
	path := filepath.Join(t.TempDir(), "rclone.conf")
	if err := os.WriteFile(path, []byte("[new]\ntype = alias\nremote = /tmp\n"), 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("RCLONE_CONFIG_NEW_REMOTE", "/var")
	// A key the file does not have is not added, as config/dump does not add it.
	t.Setenv("RCLONE_CONFIG_NEW_DESCRIPTION", "set")
	out, err := rcCheckConfigFile(context.Background(), rc.Params{"path": path})
	if err != nil {
		t.Fatal(err)
	}
	want := rc.Params{"new": rc.Params{"type": "alias", "remote": "/var"}}
	if !reflect.DeepEqual(out, want) {
		t.Fatalf("got %v, want %v", out, want)
	}
}

func TestCheckConfigFileOpensAnEncryptedFileWithItsPassword(t *testing.T) {
	writeEncryptedConfig(t, "correct horse")
	path := config.GetConfigPath()

	if _, err := rcCheckConfigFile(context.Background(), rc.Params{"path": path, "password": "wrong"}); err == nil {
		t.Fatal("expected a wrong password to fail")
	}
	out, err := rcCheckConfigFile(context.Background(), rc.Params{"path": path, "password": "correct horse"})
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(out, rc.Params{"photos": rc.Params{"type": "local"}}) {
		t.Fatalf("unexpected dump %v", out)
	}
	if config.IsEncrypted() {
		t.Fatal("checking a file must not make its password the active key")
	}
}

func TestDecryptConfigBodyUsesTheNFKCPassword(t *testing.T) {
	// "é" as one code point and as "e" plus a combining accent derive the same key.
	writeEncryptedConfig(t, "caf\u00e9")
	body, _, err := encryptedConfigBody(config.GetConfigPath())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := decryptConfigBody(body, "cafe\u0301"); err != nil {
		t.Fatalf("the decomposed password should open the file: %v", err)
	}
}
