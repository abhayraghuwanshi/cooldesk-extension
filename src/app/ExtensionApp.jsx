import { loadBackgroundColor } from '../utils/backgroundColor';
/**
 * ExtensionApp.jsx - Lightweight App for Chrome Extension
 * Only includes Overview page - excludes heavy app dependencies like TipTap, YJS, etc.
 */
import React, { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';

import './App.css';
import '../features/onboarding/OnboardingTour.css';
import '../shared/styles/bento-layout.css';
import '../shared/styles/components.css';
import '../styles/cooldesk.css';
import '../shared/styles/theme.css';
import '../shared/styles/themes/components-vars.css';
import '../shared/styles/wallpaper-enhancements.css';

// FontAwesome: import CSS statically so it's in the bundle, not injected by JS at runtime
import '@fortawesome/fontawesome-svg-core/styles.css';
import { config, library } from '@fortawesome/fontawesome-svg-core';
config.autoAddCss = false;
import { faGear, faGlobe, faPlus } from '@fortawesome/free-solid-svg-icons';

// Core services (lightweight)
import { initializeFontSize, setAndSaveFontSize } from '../utils/fontUtils';
import { useOnboarding } from '../shared/hooks/useOnboarding';

// Extension-only components
import { OverviewDashboard } from '../modules/overview/OverviewDashboard';
import { CustomizeMenu } from '../modules/overview/CustomizeMenu';
import { TemplateEditor } from '../modules/overview/TemplateEditor';
import { useOverviewLayout, useOverviewVisibility } from '../modules/overview/overviewLayouts';
import { currentTheme, THEME_PRESETS } from '../shared/data/themePresets';
import { CURATED_WALLPAPER_URLS } from '../shared/data/wallpapers';
import { UpdateButton } from '../features/updates/UpdateButton';
import { UpdatedNotice } from '../features/updates/UpdatedNotice';

// Lazy load heavy components
const OnboardingTour = React.lazy(() => import('../features/onboarding/OnboardingTour').then(module => ({ default: module.OnboardingTour })));

library.add(faPlus, faGear, faGlobe);

// Simple error boundary
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }
  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }
  componentDidCatch(error, info) {
    console.error('ErrorBoundary caught error:', error, info);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="error" style={{ marginTop: 8 }}>
          <div>Something went wrong.</div>
          <button
            className="add-link-btn"
            style={{ padding: '4px 8px', marginTop: 8 }}
            onClick={() => this.setState({ hasError: false, error: null })}
          >
            Retry
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function ExtensionApp() {
  const { shouldShowOnboarding, isManualStart, completeOnboarding, skipOnboarding, startOnboarding } = useOnboarding();
  const [layout, setLayout] = useOverviewLayout();
  const [visibleParts, setVisibleParts] = useOverviewVisibility();
  const [cardEditing, setCardEditing] = useState(false);
  const [themeClass, setThemeClass] = useState(() => {
    try {
      loadBackgroundColor();
      return `bg-${currentTheme()}`;
    } catch {
      return 'bg-crimson-fire';
    }
  });
  const [fontSize, setFontSize] = useState(() => {
    try {
      return initializeFontSize();
    } catch {
      return 'medium';
    }
  });
  // The wrapper's bg-<theme> class follows theme changes made anywhere
  // (Settings, the Customize menu, onboarding) — it used to keep the class
  // from page load until the next reload.
  useEffect(() => {
    const sync = (e) => {
      const id = e?.detail?.themeId || (() => { try { return localStorage.getItem('cooldesk-theme'); } catch { return null; } })();
      if (id) setThemeClass(`bg-${id}`);
    };
    window.addEventListener('cooldesk-theme-changed', sync);
    return () => window.removeEventListener('cooldesk-theme-changed', sync);
  }, []);

  // A saved app palette alone doesn't imply the user replaced their
  // template artwork. Only a deliberate background choice does that.
  const [gradientSelected, setGradientSelected] = useState(() => {
    try { return localStorage.getItem('cooldesk-newtab-background') === 'gradient'; }
    catch { return false; }
  });
  // Wallpaper settings
  const [wallpaperEnabled, setWallpaperEnabled] = useState(() => {
    try {
      const saved = localStorage.getItem('wallpaperEnabled');
      return saved === 'true';
    } catch {
      return false;
    }
  });
  const [wallpaperUrl, setWallpaperUrl] = useState(() => {
    try {
      return localStorage.getItem('wallpaperUrl') || 'https://images.unsplash.com/photo-1470071459604-3b5ec3a7fe05?w=1920&q=80';
    } catch {
      return 'https://images.unsplash.com/photo-1470071459604-3b5ec3a7fe05?w=1920&q=80';
    }
  });
  const [wallpaperOpacity, setWallpaperOpacity] = useState(() => {
    try {
      const saved = localStorage.getItem('wallpaperOpacity');
      return saved ? parseFloat(saved) : 0.3;
    } catch {
      return 0.3;
    }
  });
  const [wallpaperAutoRotate, setWallpaperAutoRotate] = useState(() => {
    try {
      return localStorage.getItem('wallpaperAutoRotate') === 'true';
    } catch {
      return false;
    }
  });

  // Apply wallpaper CSS
  useEffect(() => {
    const body = document.body;
    if (wallpaperEnabled && wallpaperUrl) {
      body.classList.add('wallpaper-enabled');
      body.style.setProperty('--wallpaper-url', `url("${wallpaperUrl}")`);
      body.style.setProperty('--wallpaper-opacity', String(wallpaperOpacity));
    } else {
      body.classList.remove('wallpaper-enabled');
    }
  }, [wallpaperEnabled, wallpaperUrl, wallpaperOpacity]);

  // Only rotate on tab creation. Enabling a photo in Customize must keep that photo.
  const initialWallpaper = useRef({ enabled: wallpaperEnabled, rotate: wallpaperAutoRotate, url: wallpaperUrl });
  useEffect(() => {
    const initial = initialWallpaper.current;
    if (!initial.enabled || !initial.rotate) return;
    if (sessionStorage.getItem('wallpaperSessionActive')) return;
    sessionStorage.setItem('wallpaperSessionActive', 'true');

    const curatedWallpapers = CURATED_WALLPAPER_URLS;

    // Always use the curated list — these URLs get browser-cached after first load,
    // so only the first time each image is seen costs bandwidth.
    const choices = curatedWallpapers.filter(url => url !== initial.url);
    const pool = choices.length > 0 ? choices : curatedWallpapers;
    const nextWallpaper = pool[Math.floor(Math.random() * pool.length)];
    setWallpaperUrl(nextWallpaper);
    try { localStorage.setItem('wallpaperUrl', nextWallpaper); } catch { /* Keep the live photo if storage is unavailable. */ }
  }, []);

  // One handler for the Customize menu's background controls: applies and
  // persists whichever of enabled / url / opacity / autoRotate it's given.
  const changeWallpaper = (patch) => {
    const store = (k, v) => { try { localStorage.setItem(k, String(v)); } catch { /* won't persist */ } };
    if ('background' in patch) {
      setGradientSelected(patch.background === 'gradient');
      store('cooldesk-newtab-background', patch.background);
    }
    if ('enabled' in patch) { setWallpaperEnabled(patch.enabled); store('wallpaperEnabled', patch.enabled); }
    if ('url' in patch) { setWallpaperUrl(patch.url); store('wallpaperUrl', patch.url); }
    if ('opacity' in patch) { setWallpaperOpacity(patch.opacity); store('wallpaperOpacity', patch.opacity); }
    if ('autoRotate' in patch) { setWallpaperAutoRotate(patch.autoRotate); store('wallpaperAutoRotate', patch.autoRotate); }
  };


  const handleFontSizeChange = (size) => {
    setAndSaveFontSize(size);
    setFontSize(size);
  };

  const background = wallpaperEnabled && wallpaperUrl ? 'wallpaper' : gradientSelected ? 'gradient' : 'template';
  // Remember the gradient for the picker without tinting the template after reset.
  const activeTheme = background === 'gradient' ? themeClass : 'bg-ai-midnight-nebula';
  useLayoutEffect(() => {
    const classes = ['bg-wallpaper-custom', 'bg-white-cred', ...THEME_PRESETS.map(t => `bg-${t.id}`)];
    for (const element of [document.documentElement, document.body]) {
      element.classList.remove(...classes);
      element.classList.add(activeTheme);
    }
  }, [activeTheme, themeClass]);

  const gradient = THEME_PRESETS.find(preset => 'bg-' + preset.id === themeClass)?.preview;

  return (
    <ErrorBoundary>
      <div className={`popup-wrap ${activeTheme} ${wallpaperEnabled ? 'wallpaper-enabled' : ''}`} style={{
        isolation: 'isolate',
        background: background === 'wallpaper' ? '#000' : background === 'gradient' ? gradient : 'var(--cooldesk-background-color, #121420)',
        '--section-spacing': '24px',
        '--card-spacing': '16px',
        position: 'relative',
        minHeight: '100vh'
      }}>
        <div className="cooldesk-container">
          {/* Main Content - Overview Only */}
          <TemplateEditor background={background} key={layout} layout={layout} visible={visibleParts} editing={cardEditing} onDone={() => setCardEditing(false)}>
            <OverviewDashboard
              layout={layout}
              visible={visibleParts}
              cardEditing={cardEditing}
              onCardEditingDone={() => setCardEditing(false)}
            />
          </TemplateEditor>
        </div>

        {/* Global Add Button */}
        {/* <GlobalAddButton
          workspaces={savedWorkspaces}
          onCreateWorkspace={handleCreateWorkspace}
          onAddUrlToWorkspace={handleAddUrlToWorkspace}
        /> */}

        {/* Top-right: only the update pill (it renders nothing unless an
            update is waiting). Everything about the page itself lives in
            the Customize menu, bottom-right. */}
        <div className="overview-corner-actions">
          <UpdateButton className="upd-pill--glass" />
        </div>

        <div className="overview-edit-dock">
          <CustomizeMenu
            layout={layout}
            onLayoutChange={next => { setCardEditing(false); setLayout(next); }}
            visible={visibleParts}
            onVisibleChange={setVisibleParts}
            onCustomizeCards={() => setCardEditing(true)}
            onStartTour={startOnboarding}
            wallpaper={{ background, enabled: wallpaperEnabled, url: wallpaperUrl, opacity: wallpaperOpacity, autoRotate: wallpaperAutoRotate }}
            onWallpaperChange={changeWallpaper}
            fontSize={fontSize}
            onFontSizeChange={handleFontSizeChange}
          />
        </div>

        <UpdatedNotice />

        {/* Onboarding Tour */}
        {shouldShowOnboarding && (
          <Suspense fallback={null}>
            <OnboardingTour
              onComplete={completeOnboarding}
              onSkip={skipOnboarding}
              autoPlay={!isManualStart}
              wallpaperEnabled={wallpaperEnabled}
              wallpaperUrl={wallpaperUrl}
              onWallpaperEnabledChange={enabled => changeWallpaper({ enabled, background: enabled ? 'wallpaper' : 'gradient' })}
              onWallpaperUrlChange={(v) => {
                setWallpaperUrl(v);
                localStorage.setItem('wallpaperUrl', v);
              }}
            />
          </Suspense>
        )}
      </div>
    </ErrorBoundary>
  );
}
