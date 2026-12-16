use std::io;
use std::marker::PhantomData;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::ptr::null;
use std::rc::Rc;
use windows_sys::Win32::Foundation::{WAIT_ABANDONED, WAIT_OBJECT_0, WAIT_TIMEOUT};
use windows_sys::Win32::System::Threading::{CreateMutexW, ReleaseMutex, WaitForSingleObject};

/// Windows mutex ownership is tied to the thread that takes it.
pub(crate) struct NamedMutex(OwnedHandle, PhantomData<Rc<()>>);

impl NamedMutex {
    pub(crate) fn acquire(name: &str, wait_ms: u32) -> io::Result<Self> {
        lock_named(name, wait_ms)?
            .map(|handle| Self(handle, PhantomData))
            .ok_or_else(|| io::Error::from_raw_os_error(WAIT_TIMEOUT as i32))
    }
}

/// Waits for exclusive ownership. A caller using the handle directly holds it for
/// the life of its owning thread.
pub(crate) fn lock_named(name: &str, wait_ms: u32) -> io::Result<Option<OwnedHandle>> {
    let name: Vec<_> = name.encode_utf16().chain(std::iter::once(0)).collect();
    unsafe {
        let handle = CreateMutexW(null(), 0, name.as_ptr());
        if handle.is_null() {
            return Err(io::Error::last_os_error());
        }
        let handle = OwnedHandle::from_raw_handle(handle);
        match WaitForSingleObject(handle.as_raw_handle(), wait_ms) {
            WAIT_OBJECT_0 | WAIT_ABANDONED => Ok(Some(handle)),
            WAIT_TIMEOUT => Ok(None),
            _ => Err(io::Error::last_os_error()),
        }
    }
}

impl Drop for NamedMutex {
    fn drop(&mut self) {
        unsafe { ReleaseMutex(self.0.as_raw_handle()) };
    }
}
