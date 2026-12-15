use std::io;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::ptr::null_mut;
use windows_sys::Win32::Foundation::LocalFree;
use windows_sys::Win32::Security::{
    Authorization::ConvertSidToStringSidW, GetTokenInformation, PSID, TOKEN_INFORMATION_CLASS,
    TOKEN_QUERY, TOKEN_USER, TokenUser,
};
use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

fn current_token() -> io::Result<OwnedHandle> {
    let mut token = null_mut();
    unsafe {
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(OwnedHandle::from_raw_handle(token))
    }
}

fn token_information(
    token: &OwnedHandle,
    class: TOKEN_INFORMATION_CLASS,
) -> io::Result<Vec<usize>> {
    let mut length = 0;
    unsafe {
        GetTokenInformation(token.as_raw_handle(), class, null_mut(), 0, &mut length);
        if length == 0 {
            return Err(io::Error::last_os_error());
        }
        let mut buffer = vec![0usize; (length as usize).div_ceil(size_of::<usize>())];
        if GetTokenInformation(
            token.as_raw_handle(),
            class,
            buffer.as_mut_ptr().cast(),
            length,
            &mut length,
        ) == 0
        {
            return Err(io::Error::last_os_error());
        }
        Ok(buffer)
    }
}

fn sid_string(sid: PSID) -> io::Result<String> {
    let mut string = null_mut();
    unsafe {
        if ConvertSidToStringSidW(sid, &mut string) == 0 {
            return Err(io::Error::last_os_error());
        }
        let length = (0..).take_while(|&offset| *string.add(offset) != 0).count();
        let value = String::from_utf16_lossy(std::slice::from_raw_parts(string, length));
        LocalFree(string.cast());
        Ok(value)
    }
}

fn token_user_sid(token: &OwnedHandle) -> io::Result<String> {
    let info = token_information(token, TokenUser)?;
    sid_string(unsafe { info.as_ptr().cast::<TOKEN_USER>().read().User.Sid })
}

#[cfg(feature = "tray")]
pub(crate) fn current_user_sid() -> io::Result<String> {
    token_user_sid(&current_token()?)
}

#[cfg(all(target_arch = "x86_64", not(feature = "librclone")))]
pub(crate) fn standard_user_sid() -> io::Result<String> {
    use windows_sys::Win32::Security::{
        IsWellKnownSid, TOKEN_GROUPS, TokenGroups, WinBuiltinAdministratorsSid,
        WinBuiltinBackupOperatorsSid,
    };

    let token = current_token()?;
    let sid = token_user_sid(&token)?;
    let info = token_information(&token, TokenGroups)?;
    let group_count = unsafe { info.as_ptr().cast::<u32>().read() };
    let groups = unsafe {
        let start = info
            .as_ptr()
            .cast::<u8>()
            .add(std::mem::offset_of!(TOKEN_GROUPS, Groups));
        std::slice::from_raw_parts(
            start.cast::<windows_sys::Win32::Security::SID_AND_ATTRIBUTES>(),
            group_count as usize,
        )
    };
    // Deny-only administrator groups in a filtered UAC token count too.
    if !sid.starts_with("S-1-5-21-")
        || groups.iter().any(|group| unsafe {
            IsWellKnownSid(group.Sid, WinBuiltinAdministratorsSid) != 0
                || IsWellKnownSid(group.Sid, WinBuiltinBackupOperatorsSid) != 0
        })
    {
        return Err(io::Error::from(io::ErrorKind::PermissionDenied));
    }
    Ok(sid)
}

#[cfg(all(target_arch = "x86_64", not(feature = "librclone")))]
pub(crate) fn account_sid(account: &str) -> io::Result<String> {
    use std::ptr::null;
    use windows_sys::Win32::Security::{LookupAccountNameW, SID_NAME_USE};
    if account.starts_with("S-1-") {
        return Ok(account.to_owned());
    }
    let name: Vec<_> = account.encode_utf16().chain([0]).collect();
    let mut sid_size = 0;
    let mut domain_size = 0;
    let mut kind = SID_NAME_USE::default();
    unsafe {
        LookupAccountNameW(
            null(),
            name.as_ptr(),
            null_mut(),
            &mut sid_size,
            null_mut(),
            &mut domain_size,
            &mut kind,
        );
        if sid_size == 0 {
            return Err(io::Error::last_os_error());
        }
        let mut sid = vec![0usize; (sid_size as usize).div_ceil(size_of::<usize>())];
        let mut domain = vec![0u16; domain_size as usize];
        if LookupAccountNameW(
            null(),
            name.as_ptr(),
            sid.as_mut_ptr().cast(),
            &mut sid_size,
            domain.as_mut_ptr(),
            &mut domain_size,
            &mut kind,
        ) == 0
        {
            return Err(io::Error::last_os_error());
        }
        sid_string(sid.as_mut_ptr().cast())
    }
}
