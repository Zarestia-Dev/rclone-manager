package main

import (
	"bytes"
	"context"
	"errors"
	"os"
	"path/filepath"

	"github.com/rclone/rclone/fs"
	"github.com/rclone/rclone/fs/cache"
	"github.com/rclone/rclone/fs/config"
	"github.com/rclone/rclone/fs/config/configfile"
	"github.com/rclone/rclone/fs/rc"
	"github.com/rclone/rclone/fs/rc/jobs"
	"github.com/unknwon/goconfig" //nolint:misspell // the package rclone reads config files with
)

func init() {
	rc.Add(rc.Call{
		Path:  "config/usefile",
		Fn:    rcUseConfigFile,
		Title: "Switch to another config file and forget the remotes loaded from the current one.",
		Help: `
Parameters:
- path: the config file to use
- reload: read the current file again (path is optional): the file was replaced on disk, and
  the filesystems and VFS opened from the old contents are closed

config/setpath only changes the path. The remotes already loaded stay until rclone sees
that the file on disk changed, which it decides by the new file's time and size alone:
a new file that does not exist yet, cannot be read, or has the same time and size as the
old one is never loaded, and the next save writes the old remotes into it.
`,
	})
	rc.Add(rc.Call{
		Path:  "config/checkfile",
		Fn:    rcCheckConfigFile,
		Title: "Read a config file as config/dump would, without using it.",
		Help: `
Parameters:
- path: the config file to read
- password: its password, when the file is encrypted

Returns the file's remotes in the form config/dump gives them, environment variables
(RCLONE_CONFIG_<REMOTE>_<KEY>) before the file's own values. The config in use and its
key are left alone. The config editor checks a new version of the file with it before the
version replaces the file in use.
`,
	})
}

func rcCheckConfigFile(ctx context.Context, in rc.Params) (out rc.Params, err error) {
	path, err := in.GetString("path")
	if err != nil {
		return nil, err
	}
	password, err := in.GetString("password")
	if err != nil && !rc.IsErrParamNotFound(err) {
		return nil, err
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	body, encrypted, err := encryptedConfigBody(path)
	if err != nil {
		return nil, err
	}
	if encrypted {
		if data, err = decryptConfigBody(body, password); err != nil {
			return nil, err
		}
	}
	file, err := goconfig.LoadFromReader(bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	out = rc.Params{}
	for _, section := range file.GetSectionList() {
		remote := rc.Params{}
		for _, key := range file.GetKeyList(section) {
			remote[key], _ = file.GetValue(section, key)
			// The same preference as config.GetValue, which config/dump reads through.
			if value, found := os.LookupEnv(fs.ConfigToEnv(section, key)); found {
				remote[key] = value
			}
		}
		out[section] = remote
	}
	return out, nil
}

func rcUseConfigFile(ctx context.Context, in rc.Params) (out rc.Params, err error) {
	reload, err := in.GetBool("reload")
	if err != nil && !rc.IsErrParamNotFound(err) {
		return nil, err
	}
	previous := config.GetConfigPath()
	path := previous
	if _, given := in["path"]; given || !reload {
		if path, err = in.GetString("path"); err != nil {
			return nil, err
		}
	}
	if path == "" {
		return nil, errors.New("config/usefile requires a path to a file")
	}
	absolute, err := filepath.Abs(path)
	if err != nil {
		return nil, err
	}
	if previous == absolute && !reload {
		return rc.Params{"changed": false}, nil
	}
	// The FFI lock waits for synchronous calls. An async job could still access the old config.
	jobList, err := rc.Calls.Get("job/list").Fn(ctx, nil)
	if err != nil {
		return nil, err
	}
	currentJob, _ := jobs.GetJobID(ctx)
	for _, id := range jobList["runningIds"].([]int64) {
		if id != currentJob {
			return nil, errors.New("wait for running rclone jobs to finish before switching config files")
		}
	}
	if safVFSBusy() {
		return nil, errors.New("wait for the documents provider to finish its writes before switching config files")
	}
	if err = config.SetConfigPath(path); err != nil {
		return nil, err
	}
	if config.GetConfigPath() == "" {
		_ = config.SetConfigPath(previous)
		return nil, errors.New("config/usefile requires a path to a file")
	}
	// The VFS and filesystem cache can both hold the old remote under the same name.
	dropAllVFS()
	cache.Clear()
	config.ClearConfigPassword()
	// A new storage loads the new file the next time a remote is read.
	configfile.Install()
	return rc.Params{"changed": true}, nil
}
