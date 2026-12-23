use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Availability {
    Available,
    RequiresMacOs26,
    IneligibleDevice,
    Disabled,
    ModelNotReady,
    Unavailable,
    SdkUnavailable,
}

#[cfg(target_os = "macos")]
mod mac {
    use std::ffi::{c_char, c_void, CStr, CString};
    use tokio::sync::{oneshot, Semaphore, SemaphorePermit};

    use super::Availability;

    type Callback = unsafe extern "C" fn(*mut c_void, *const c_char, i32);
    extern "C" {
        fn cooldesk_apple_intelligence_status() -> i32;
        fn cooldesk_apple_intelligence_respond(
            prompt: *const c_char,
            context: *mut c_void,
            complete: Callback,
        );
    }

    static GENERATION: Semaphore = Semaphore::const_new(1);
    type Reply = (oneshot::Sender<Result<String, String>>, SemaphorePermit<'static>);

    pub fn status() -> Availability {
        match unsafe { cooldesk_apple_intelligence_status() } {
            0 => Availability::Available,
            1 => Availability::RequiresMacOs26,
            2 => Availability::IneligibleDevice,
            3 => Availability::Disabled,
            4 => Availability::ModelNotReady,
            6 => Availability::SdkUnavailable,
            _ => Availability::Unavailable,
        }
    }

    unsafe extern "C" fn complete(context: *mut c_void, text: *const c_char, error: i32) {
        // Swift calls this exactly once. Its string is borrowed for the call.
        let reply = Box::from_raw(context.cast::<Reply>());
        let text = CStr::from_ptr(text).to_string_lossy().into_owned();
        let _ = reply.0.send(if error == 0 { Ok(text) } else { Err(text) });
    }

    fn request_text(prompt: &str, clipboard_text: Option<&str>) -> Result<CString, String> {
        let prompt = prompt.trim();
        if prompt.is_empty() || prompt.chars().take(4001).count() > 4000 {
            return Err("Enter a prompt between 1 and 4,000 characters.".into());
        }
        let text = if let Some(clip) = clipboard_text.map(str::trim).filter(|clip| !clip.is_empty()) {
            if clip.chars().take(3001).count() > 3000 {
                return Err("Use up to 3,000 characters of clipboard text.".into());
            }
            serde_json::json!({ "question": prompt, "clipboard": clip }).to_string()
        } else {
            prompt.to_owned()
        };
        CString::new(text).map_err(|_| "The prompt contains an invalid character.".into())
    }

    pub async fn respond(prompt: String, clipboard_text: Option<String>) -> Result<String, String> {
        let prompt = request_text(&prompt, clipboard_text.as_deref())?;
        if !matches!(status(), Availability::Available) {
            return Err("Apple Intelligence is currently unavailable on this Mac.".into());
        }
        let permit = GENERATION.try_acquire().map_err(|_| "Apple Intelligence is already answering a question.")?;
        let (send, receive) = oneshot::channel();
        let reply = Box::into_raw(Box::new((send, permit)));
        // The bridge copies the prompt before returning and owns the reply
        // until it calls back, even if the app window closes in the meantime.
        unsafe { cooldesk_apple_intelligence_respond(prompt.as_ptr(), reply.cast(), complete) };
        receive.await.map_err(|_| "Apple Intelligence did not return a response.")?
    }

    #[cfg(test)]
    mod tests {
        use super::request_text;

        #[test]
        fn clipboard_is_separate_from_the_question() {
            let message = request_text("Summarize this", Some("\"second question\"\nnotes")).unwrap();
            let value: serde_json::Value = serde_json::from_slice(message.as_bytes()).unwrap();
            assert_eq!(value["question"], "Summarize this");
            assert_eq!(value["clipboard"], "\"second question\"\nnotes");
        }

        #[test]
        fn clipboard_is_optional_and_bounded() {
            assert_eq!(request_text(" Hello ", None).unwrap().as_bytes(), b"Hello");
            assert!(request_text("Summarize this", Some(&"a".repeat(3001))).is_err());
        }
    }
}

#[tauri::command]
pub fn apple_intelligence_status() -> Availability {
    #[cfg(target_os = "macos")]
    return mac::status();
    #[cfg(not(target_os = "macos"))]
    Availability::Unavailable
}

#[tauri::command]
pub async fn apple_intelligence_respond(prompt: String, clipboard_text: Option<String>) -> Result<String, String> {
    #[cfg(target_os = "macos")]
    return mac::respond(prompt, clipboard_text).await;
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (prompt, clipboard_text);
        Err("Apple Intelligence is available on supported Macs.".into())
    }
}
