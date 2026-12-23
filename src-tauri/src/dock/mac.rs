// macOS: allow panels to render over another app's fullscreen Space.
// See `dock.rs` for the module-level overview of what this is for.
//
// `CanJoinAllSpaces` alone (Tauri's own `set_visible_on_all_workspaces`) only
// follows the user across *ordinary* Spaces. A fullscreen app (e.g. Chrome's
// green-button fullscreen) gets its own dedicated Space, and a window needs
// the separate `FullScreenAuxiliary` collection-behavior bit plus a level at
// or above `NSStatusWindowLevel` to be allowed to render on top of Spaces at
// all — set below in `promote_spotlight_over_fullscreen_spaces`.
//
// That combination is necessary but not sufficient for showing over
// *another app's* fullscreen Space, though: empirically (confirmed by
// logging `NSWindow.occlusionState`/`isOnActiveSpace` and the frontmost app
// while another app was fullscreen) a window with only the public
// collection-behavior bits set stays parked on the ordinary desktop Space —
// invisible — even though macOS never switches frontmost app away from the
// fullscreen one. Getting the window to actually join that fullscreen Space
// needs the private Spaces API in `cgs.rs`, called from
// `show_over_fullscreen_spaces` below.
//
// All functions here reach into the raw NSWindow via objc2, which AppKit
// requires happen on the main thread — callers must dispatch through
// `AppHandle::run_on_main_thread` rather than calling these directly from a
// background thread (e.g. an async Tauri command runs on a tokio worker).

use core_foundation::base::{CFType, TCFType};
use core_foundation::boolean::CFBoolean;
use core_foundation::number::CFNumber;
use core_foundation::string::{CFString, CFStringRef};
use objc2_app_kit::{NSApplication, NSEvent, NSScreen, NSWindow, NSWindowCollectionBehavior, NSFloatingWindowLevel, NSNormalWindowLevel, NSStatusWindowLevel};

/// AppKit-space `(frame, visibleFrame)` — each as `(x, y, width, height)` in
/// points, bottom-left origin — of the screen the cursor is currently on.
///
/// The drawer/handle is positioned from this instead of Tauri's monitor
/// APIs, which are unusable for this on a multi-monitor Mac: tao's
/// "physical" monitor rects scale each display's point bounds by *that
/// display's own* scale factor (so rects from a 2x built-in and a 1x
/// external aren't in one shared coordinate space), its `set_position`
/// converts back using the *window's* current scale factor, and it flips Y
/// using only the primary display's height. Any mix of those (moving from a
/// Retina laptop to a 1x external, or to a display arranged above/below)
/// landed the panel on the wrong screen or half off-screen. `NSEvent.mouseLocation`
/// and `NSScreen.frame` share one global point space, so no conversion is
/// needed here at all.
///
/// `visibleFrame` excludes that display's menu bar and Dock — each display
/// gets its own menu bar in a multi-monitor setup, and the real Dock/menu bar
/// sit at a window level above ours, so anything placed flush against the
/// full frame's edge renders (and receives clicks) underneath them.
///
/// Must run on the main thread (NSScreen access).
pub fn cursor_screen_rects() -> Option<((f64, f64, f64, f64), (f64, f64, f64, f64))> {
    let mtm = objc2::MainThreadMarker::new()?;
    let cursor = NSEvent::mouseLocation();
    let screens = NSScreen::screens(mtm);
    // Inclusive bounds: the cursor pinned against a screen's outermost
    // edge reports exactly `origin + size` on that axis.
    let screen = screens
        .iter()
        .find(|s| {
            let f = s.frame();
            cursor.x >= f.origin.x
                && cursor.x <= f.origin.x + f.size.width
                && cursor.y >= f.origin.y
                && cursor.y <= f.origin.y + f.size.height
        })
        .or_else(|| NSScreen::mainScreen(mtm))
        .or_else(|| screens.iter().next())?;
    Some(screen_rects(&screen))
}

fn screen_rects(screen: &NSScreen) -> ((f64, f64, f64, f64), (f64, f64, f64, f64)) {
    let f = screen.frame();
    let v = screen.visibleFrame();
    (
        (f.origin.x, f.origin.y, f.size.width, f.size.height),
        (v.origin.x, v.origin.y, v.size.width, v.size.height),
    )
}

/// Exposed height of the system Dock on this screen. An auto-hidden Dock
/// can slide into view without changing NSScreen.visibleFrame.
pub fn bottom_dock_inset((x, y, width, _): (f64, f64, f64, f64)) -> f64 {
    use core_foundation::dictionary::CFDictionary;
    use core_graphics::{display::CGDisplay, window};

    let Some(list) = window::copy_window_info(window::kCGWindowListOptionOnScreenOnly, 0) else {
        return 0.0;
    };
    // Quartz points start at the primary display's top left.
    let bottom = CGDisplay::main().bounds().size.height - y;
    let value = |dict: &CFDictionary, key: &CFString| {
        dict.find(key.as_CFTypeRef().cast()).map(|ptr| unsafe {
            CFType::wrap_under_get_rule(*ptr)
        })
    };
    let owner = CFString::from_static_string("kCGWindowOwnerName");
    let layer = CFString::from_static_string("kCGWindowLayer");
    let bounds = CFString::from_static_string("kCGWindowBounds");
    list.iter().filter_map(|ptr| {
        let dict = unsafe { CFDictionary::wrap_under_get_rule((*ptr).cast()) };
        if value(&dict, &layer)?.downcast::<CFNumber>()?.to_i64()? != 20
            || value(&dict, &owner)?.downcast::<CFString>()?.to_string() != "Dock" {
            return None;
        }
        let rect = value(&dict, &bounds)?.downcast::<CFDictionary>()?;
        let n = |key| value(&rect, &CFString::from_static_string(key))?.downcast::<CFNumber>()?.to_f64();
        let (left, top, w, h) = (n("X")?, n("Y")?, n("Width")?, n("Height")?);
        let exposed = bottom - top;
        (w > h && left + w / 2.0 >= x && left + w / 2.0 < x + width
            && exposed > 2.0 && top + h >= bottom - 2.0).then_some(exposed)
    }).fold(0.0, f64::max)
}

/// Applies an AppKit-space frame (points, bottom-left origin) to the window
/// in one `setFrame` call — skipped entirely when the window is already
/// there. Two back-to-back resizes (approximate, then corrected) on this
/// backdrop-filter-heavy WKWebView used to leave part of the window showing
/// stale pixels (wallpaper-mode glass cards rendering as a frozen, blurred
/// smear until a full reload), and `setFrame_display(_, true)` forces a
/// redisplay even when nothing changed, so re-opening the drawer in the same
/// spot shouldn't touch AppKit's layout/paint pipeline at all.
///
/// Must run on the main thread. Returns the frame in place afterward, for
/// the hover/leave-intent watcher snapshots.
pub fn set_window_frame(
    window: &tauri::Window,
    (x, y, w, h): (f64, f64, f64, f64),
) -> Option<(f64, f64, f64, f64)> {
    let ptr = window.ns_window().ok()?;
    let ns_window: &NSWindow = unsafe { &*(ptr as *mut NSWindow) };
    let current = ns_window.frame();
    let unchanged = (current.origin.x - x).abs() < 0.5
        && (current.origin.y - y).abs() < 0.5
        && (current.size.width - w).abs() < 0.5
        && (current.size.height - h).abs() < 0.5;
    if !unchanged {
        let mut target = current; // reuse the type; every field is overwritten below
        target.origin.x = x;
        target.origin.y = y;
        target.size.width = w;
        target.size.height = h;
        ns_window.setFrame_display(target, true);
    }
    Some((x, y, w, h))
}

/// Experimental "macOS Dock" look for the vertical sidebar: makes the window
/// itself non-opaque so only the page's own cards paint and the desktop /
/// app behind shows through the gaps — no panel container. The clear window
/// + webview background colors are set alongside this via
/// `set_page_background` in `surfaces::expand`.
///
/// Only ever applied to the sidebar / dock-bar windows: the main window is
/// deliberately opaque (see `ensure_main_window`) because
/// `backdrop-filter` renders unreliably in a transparent WKWebView — the
/// frontend's `dock-see-through` CSS drops every backdrop-filter while this
/// is on for the same reason.
///
/// Must run on the main thread.
pub fn set_see_through(window: &tauri::Window, on: bool) {
    let Ok(ptr) = window.ns_window() else { return };
    let ns_window: &NSWindow = unsafe { &*(ptr as *mut NSWindow) };
    ns_window.setOpaque(!on);
}

/// Lets a window follow the user across *ordinary* Space switches (the
/// original, pre-fullscreen-overlay behavior). Used by the sidebar/handle
/// drawer, which just needs to not vanish when the user switches desktops —
/// it does not need to render over another app's fullscreen Space, and must
/// stay a normal, single-level, Cmd+Tab-able window so it can be brought
/// back to a full window afterward. Do not add `Stationary`, `IgnoresCycle`,
/// or an elevated window level here — see `promote_spotlight_over_fullscreen_spaces`
/// for why those are dangerous outside the spotlight overlay: applying them
/// to the main window previously left it pinned above normal window
/// management, unreachable from the in-app "back to full window" control.
pub fn allow_over_fullscreen_spaces(window: &tauri::Window) {
    let Ok(ptr) = window.ns_window() else { return };
    let ns_window: &NSWindow = unsafe { &*(ptr as *mut NSWindow) };
    let behavior = ns_window.collectionBehavior()
        | NSWindowCollectionBehavior::CanJoinAllSpaces
        | NSWindowCollectionBehavior::FullScreenAuxiliary;
    ns_window.setCollectionBehavior(behavior);
}

/// For transient overlays: on top of `allow_over_fullscreen_spaces`'s bits, adds
/// `Stationary` + `IgnoresCycle` and raises the window to `NSStatusWindowLevel`
/// so the overlay can actually render above another app's fullscreen Space
/// (see the module doc comment). This combination makes a window behave like
/// a system status item rather than a normal document window — fine for a
/// transient search overlay the user dismisses, wrong for anything the user
/// needs to keep interacting with (the sidebar/handle drawer). Do not call
/// this on `main` or `handle`.
pub fn promote_overlay_over_fullscreen_spaces(window: &tauri::Window) {
    let Ok(ptr) = window.ns_window() else { return };
    let ns_window: &NSWindow = unsafe { &*(ptr as *mut NSWindow) };
    let behavior = ns_window.collectionBehavior()
        | NSWindowCollectionBehavior::CanJoinAllSpaces
        | NSWindowCollectionBehavior::FullScreenAuxiliary
        | NSWindowCollectionBehavior::Stationary
        | NSWindowCollectionBehavior::IgnoresCycle;
    ns_window.setCollectionBehavior(behavior);
    ns_window.setLevel(NSStatusWindowLevel);
}

/// Brings the window on-screen over another app's fullscreen Space.
///
/// This is deliberately NOT `window.show()` / `window.set_focus()` (Tauri's
/// own APIs, backed by tao): both of those end up calling
/// `NSWindow.makeKeyAndOrderFront:` followed by
/// `NSApplication.activateIgnoringOtherApps:YES`
/// (tao's `platform_impl/macos/util/async.rs::set_focus`), and while that
/// activation call turned out not to be what breaks fullscreen overlay (see
/// module doc comment), `orderFrontRegardless()` + `makeKeyWindow()` here
/// keeps focus behavior consistent with the CGS join below without
/// depending on tao's internal call path.
///
/// `activateIgnoringOtherApps(true)` IS still called below, same as tao's
/// path — omitting it (as this function originally did) makes our window
/// key *within our own app*, but doesn't take frontmost-application status
/// away from whatever app currently has it. Invoking spotlight while a
/// different app (e.g. VS Code) is focused then shows the window without
/// actually routing keyboard input to it: the OS keeps delivering keystrokes
/// to the still-frontmost other app, so the search input never receives
/// focus even though `makeKeyWindow()` succeeded at the window level.
pub fn show_over_fullscreen_spaces(window: &tauri::Window) {
    let Ok(ptr) = window.ns_window() else { return };
    let ns_window: &NSWindow = unsafe { &*(ptr as *mut NSWindow) };
    // The public collectionBehavior route (set in `allow_over_fullscreen_spaces`)
    // does not actually join another app's fullscreen Space — see the
    // module and `cgs` doc comments. This explicitly adds the window to
    // whatever Space(s) are currently on-screen via the private Spaces API,
    // which does.
    super::cgs::join_active_spaces(ns_window.windowNumber() as i64);
    ns_window.orderFrontRegardless();
    ns_window.makeKeyWindow();
    if let Some(mtm) = objc2::MainThreadMarker::new() {
        NSApplication::sharedApplication(mtm).activateIgnoringOtherApps(true);
    }
}

/// Dock/sidebar-only: joins whatever Space(s) are currently active/on-screen
/// (including a fullscreen one belonging to another app) via the same private
/// Spaces API `show_over_fullscreen_spaces` uses for the spotlight overlay —
/// but, unlike that function, does not mark the window
/// `Stationary`/`IgnoresCycle`, or steal key-window focus. The drawer/handle
/// must stay a normal, single-level, Cmd+Tab-able window reachable from the
/// in-app "back to full window" control (see `allow_over_fullscreen_spaces`'s
/// doc comment for the regression that came from skipping that constraint).
///
/// A CGS Space join is a one-time snapshot of whatever Space is active right
/// now, not a standing subscription — call this again whenever the window is
/// (re)shown AND periodically while it stays visible, so it keeps following
/// the user across later Space switches instead of only covering the Space
/// active at the moment it was first expanded/collapsed.
///
/// The Dock bar and pet handle also need an elevated level in fullscreen.
pub fn join_fullscreen_space(window: &tauri::Window) {
    let Ok(ptr) = window.ns_window() else { return };
    let ns_window: &NSWindow = unsafe { &*(ptr as *mut NSWindow) };
    if matches!(window.label(), "bar" | "bar-handle") {
        let level = if any_fullscreen_space() { NSStatusWindowLevel } else { NSFloatingWindowLevel };
        if ns_window.level() != level {
            ns_window.setLevel(level);
        }
    }
    super::cgs::join_active_spaces(ns_window.windowNumber() as i64);
}

/// Global screen-coordinate location of the real system cursor (AppKit's
/// bottom-left-origin space), regardless of which app is currently active.
/// Needed for the handle's hover-to-expand behaviour: a WKWebView's DOM hover
/// events (`:hover`, `mouseenter`/`mouseleave`) are backed by an
/// `NSTrackingArea` created with the default `.activeInActiveApp` option,
/// which only fires while *this* app is the active/frontmost one — never
/// true for a handle that sits at the screen edge over whatever app the user
/// is actually using, so the DOM events silently never fire. Polling the real
/// cursor position from the Rust side sidesteps that restriction entirely.
///
/// Unlike the rest of this file, this is safe to call from a background
/// thread: `NSEvent.mouseLocation` only reads global window-server cursor
/// state — it doesn't touch any NSWindow/NSView, which is what forces the
/// other functions here onto the main thread.
pub fn cursor_location() -> (f64, f64) {
    let point = NSEvent::mouseLocation();
    (point.x, point.y)
}

/// AppKit screen-coordinate frame (bottom-left origin), as
/// `(x, y, width, height)`, of a window's current position — a one-time
/// snapshot meant to be cached by the caller and compared against repeated
/// `cursor_location()` polls, rather than re-read on every poll tick (which
/// would need a `run_on_main_thread` round-trip per tick, since — unlike
/// `cursor_location` — this does touch the NSWindow).
pub fn window_frame(window: &tauri::Window) -> Option<(f64, f64, f64, f64)> {
    let ptr = window.ns_window().ok()?;
    let ns_window: &NSWindow = unsafe { &*(ptr as *mut NSWindow) };
    let frame = ns_window.frame();
    Some((frame.origin.x, frame.origin.y, frame.size.width, frame.size.height))
}

/// Reverses `allow_over_fullscreen_spaces` and `promote_overlay_over_fullscreen_spaces` — used when a window goes back to
/// being a normal, single-Space document window (e.g. dock disabled).
///
/// Normal level and `FullScreenPrimary`, so the green button / ⌃⌘F can take
/// the full app fullscreen again. This used to drop the window to
/// `NSFloatingWindowLevel`, and AppKit won't make a floating window
/// fullscreen — after any trip through the dock, fullscreen was gone.
pub fn restrict_to_current_space(window: &tauri::Window) {
    let Ok(ptr) = window.ns_window() else { return };
    let ns_window: &NSWindow = unsafe { &*(ptr as *mut NSWindow) };
    let behavior = (ns_window.collectionBehavior()
        & !(NSWindowCollectionBehavior::CanJoinAllSpaces
            | NSWindowCollectionBehavior::FullScreenAuxiliary
            | NSWindowCollectionBehavior::Stationary
            | NSWindowCollectionBehavior::IgnoresCycle))
        | NSWindowCollectionBehavior::FullScreenPrimary;
    ns_window.setCollectionBehavior(behavior);
    ns_window.setLevel(NSNormalWindowLevel);
}

/// The macOS Dock's own settings (System Settings → Desktop & Dock), read
/// from its preferences domain `com.apple.dock`.
#[derive(Debug, Clone)]
pub struct MacDockPrefs {
    /// "bottom", "left" or "right".
    pub orientation: String,
    /// "Automatically hide and show the Dock".
    pub autohide: bool,
    /// Icon size in points (the Dock's thickness, minus its padding).
    pub tile_size: f64,
    /// Whether magnification is enabled. When it is, the Dock grows beyond
    /// `tile_size` as the pointer enters its reveal zone.
    pub magnification: bool,
    /// Magnified icon size in points. This is the footprint we must clear for
    /// an auto-hidden system Dock, not merely its resting icon size.
    pub large_size: f64,
}

#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    fn CFPreferencesCopyAppValue(key: CFStringRef, application_id: CFStringRef) -> core_foundation::base::CFTypeRef;
    fn CFPreferencesAppSynchronize(application_id: CFStringRef) -> u8;
}

fn dock_pref(key: &str) -> Option<CFType> {
    let app = CFString::new("com.apple.dock");
    let key = CFString::new(key);
    unsafe {
        let raw = CFPreferencesCopyAppValue(key.as_concrete_TypeRef(), app.as_concrete_TypeRef());
        if raw.is_null() { None } else { Some(CFType::wrap_under_create_rule(raw)) }
    }
}

/// Reads the macOS Dock's current settings. Re-syncs the preferences domain
/// first so a change the user just made in System Settings is picked up.
/// Missing keys fall back to macOS's defaults (bottom, always shown, 48pt).
/// Cheap (an in-process preferences read, no subprocess); safe off the main
/// thread.
pub fn mac_dock_prefs() -> MacDockPrefs {
    unsafe {
        let app = CFString::new("com.apple.dock");
        CFPreferencesAppSynchronize(app.as_concrete_TypeRef());
    }
    let orientation = dock_pref("orientation")
        .and_then(|v| v.downcast::<CFString>())
        .map(|v| v.to_string())
        .filter(|v| v == "left" || v == "right" || v == "bottom")
        .unwrap_or_else(|| "bottom".to_string());
    let autohide = dock_pref("autohide")
        .and_then(|v| {
            v.downcast::<CFBoolean>()
                .map(bool::from)
                .or_else(|| v.downcast::<CFNumber>().and_then(|n| n.to_i64()).map(|n| n != 0))
        })
        .unwrap_or(false);
    let tile_size = dock_pref("tilesize")
        .and_then(|v| v.downcast::<CFNumber>())
        .and_then(|n| n.to_f64())
        .filter(|n| *n > 0.0)
        .unwrap_or(48.0);
    let magnification = dock_pref("magnification")
        .and_then(|v| {
            v.downcast::<CFBoolean>()
                .map(bool::from)
                .or_else(|| v.downcast::<CFNumber>().and_then(|n| n.to_i64()).map(|n| n != 0))
        })
        .unwrap_or(false);
    let large_size = dock_pref("largesize")
        .and_then(|v| v.downcast::<CFNumber>())
        .and_then(|n| n.to_f64())
        .filter(|n| *n > 0.0)
        .unwrap_or(tile_size);
    MacDockPrefs { orientation, autohide, tile_size, magnification, large_size }
}

/// System Settings → Accessibility → Display → Reduce transparency. While it's
/// on, macOS draws every blur (`set_glass_backdrop` too) as solid grey.
pub fn reduce_transparency() -> bool {
    let workspace = objc2_app_kit::NSWorkspace::sharedWorkspace();
    unsafe { objc2::msg_send![&*workspace, accessibilityDisplayShouldReduceTransparency] }
}

/// Whether any display is showing an app's fullscreen Space right now.
pub fn any_fullscreen_space() -> bool {
    super::cgs::any_active_space_fullscreen()
}

thread_local! {
    /// The blur view behind each window's glass shelf, by window label. Main
    /// thread only (AppKit), hence thread-local rather than a static Mutex.
    static GLASS_VIEWS: std::cell::RefCell<std::collections::HashMap<String, objc2::rc::Retained<objc2_app_kit::NSVisualEffectView>>> =
        Default::default();
}

/// Native macOS blur ("vibrancy", the material the system Dock and menus
/// use) behind the dock's Glass shelf. CSS can't do this: backdrop-filter in
/// a transparent WKWebView only sees the page, not the desktop behind it.
///
/// `rect` is the shelf's box in CSS px (= points), top-left origin, plus its
/// corner radius; the blur covers exactly that, so the see-through margin
/// around the pill stays clear. `None` removes it. Returns whether the blur
/// is in place. Must run on the main thread.
pub fn set_glass_backdrop(window: &tauri::Window, rect: Option<(f64, f64, f64, f64, f64)>) -> bool {
    use objc2_app_kit::{NSVisualEffectBlendingMode, NSVisualEffectMaterial, NSVisualEffectState, NSVisualEffectView, NSWindowOrderingMode};
    use objc2_foundation::{NSPoint, NSRect, NSSize};

    let Some(mtm) = objc2::MainThreadMarker::new() else { return false };
    let Ok(ptr) = window.ns_window() else { return false };
    let ns_window: &NSWindow = unsafe { &*(ptr as *mut NSWindow) };
    let Some(content) = ns_window.contentView() else { return false };
    let label = window.label().to_string();
    let always_dark = label == "sidebar"; // its text is light in both appearances
    GLASS_VIEWS.with(|views| {
        let mut views = views.borrow_mut();
        let Some((x, y, width, height, radius)) = rect else {
            if let Some(view) = views.remove(&label) {
                view.removeFromSuperview();
            }
            return true;
        };
        let view = views
            .entry(label)
            .or_insert_with(|| {
                let view = NSVisualEffectView::new(mtm);
                // Follows the system's light/dark appearance, like the Dock.
                view.setMaterial(NSVisualEffectMaterial::Popover);
                if always_dark {
                    use objc2_app_kit::{NSAppearance, NSAppearanceCustomization, NSAppearanceNameDarkAqua};
                    view.setAppearance(NSAppearance::appearanceNamed(unsafe { NSAppearanceNameDarkAqua }).as_deref());
                }
                view.setBlendingMode(NSVisualEffectBlendingMode::BehindWindow);
                // Active even while CoolDesk isn't the frontmost app, which
                // is nearly always for a dock.
                view.setState(NSVisualEffectState::Active);
                view.setWantsLayer(true);
                // Below the web view's own content, so the page draws on top.
                content.addSubview_positioned_relativeTo(&view, NSWindowOrderingMode::Below, None);
                view
            })
            .clone();
        let bounds = content.bounds();
        let top = if content.isFlipped() { y } else { bounds.size.height - y - height };
        view.setFrame(NSRect::new(NSPoint::new(x, top), NSSize::new(width, height)));
        if let Some(layer) = view.layer() {
            layer.setCornerRadius(radius);
            layer.setMasksToBounds(true);
        }
        true
    })
}
