import { loadBackgroundColor, saveBackgroundColor } from '../../../utils/backgroundColor';
import { useCallback, useState } from 'react';
import { fontFamilies } from '../../../utils/fontUtils';
import FontFamilyDropdown from './FontFamilyDropdown';
import FontSizeDropdown from './FontSizeDropdown';
import { FEATURED_WALLPAPERS, moreWallpapers } from '../../../shared/data/wallpapers';
import { useT } from '../../../shared/i18n';
const ThemesTab = ({
  selectedTheme,
  fontSize,
  fontFamily,
  onThemeChange,
  onFontSizeChange,
  onFontFamilyChange,
  wallpaperEnabled = false,
  wallpaperUrl = 'https://source.unsplash.com/1920x1080/?nature',
  wallpaperOpacity = 0.3,
  wallpaperAutoRotate = false,
  onWallpaperEnabledChange = () => { },
  onWallpaperUrlChange = () => { },
  onWallpaperOpacityChange = () => { },
  onWallpaperAutoRotateChange = () => { },
  unsplashApiKey = '',
  onUnsplashApiKeyChange = () => { }
}) => {
  const t = useT();
  const [solidColor, setSolidColor] = useState(loadBackgroundColor);
  const [showAllThemes, setShowAllThemes] = useState(false);
  const [showUnsplash, setShowUnsplash] = useState(false);
  // Remember the last gradient theme so switching back from Wallpaper restores it
  const [lastGradient, setLastGradient] = useState(
    wallpaperEnabled || selectedTheme === 'solid-color' ? 'crimson-fire' : (selectedTheme || 'crimson-fire')
  );
  const [unsplashSearchQuery, setUnsplashSearchQuery] = useState('');
  const [unsplashResults, setUnsplashResults] = useState([]);
  const [unsplashLoading, setUnsplashLoading] = useState(false);
  const [unsplashError, setUnsplashError] = useState('');

  // Search Unsplash for wallpapers
  const searchUnsplash = useCallback(async (query) => {
    if (!unsplashApiKey) {
      setUnsplashError(t('ap.enterKeyFirst'));
      return;
    }
    if (!query.trim()) {
      setUnsplashError(t('ap.enterTerm'));
      return;
    }

    setUnsplashLoading(true);
    setUnsplashError('');

    try {
      const response = await fetch(
        `https://api.unsplash.com/search/photos?query=${encodeURIComponent(query)}&per_page=12&orientation=landscape`,
        {
          headers: {
            'Authorization': `Client-ID ${unsplashApiKey}`
          }
        }
      );

      if (!response.ok) {
        if (response.status === 401) {
          throw new Error('Invalid API key. Please check your Unsplash API key.');
        }
        throw new Error(`Failed to fetch: ${response.status}`);
      }

      const data = await response.json();
      setUnsplashResults(data.results || []);

      if (data.results?.length === 0) {
        setUnsplashError('No results found. Try a different search term.');
      }
    } catch (err) {
      console.error('Unsplash search error:', err);
      setUnsplashError(err.message || 'Failed to search Unsplash');
    } finally {
      setUnsplashLoading(false);
    }
  }, [unsplashApiKey, t]);




  // Theme options with font family pairings (includes gradient themes + customizable wallpaper theme)
  const themes = [
    {
      id: 'wallpaper-custom',
      name: 'Custom Wallpaper',
      description: 'Use your own background image',
      type: 'wallpaper',
      fontFamily: 'inter'
    },
    {
      id: 'ai-midnight-nebula',
      name: 'AI Midnight Nebula',
      description: 'Deep space theme with blue and purple nebula effects',
      type: 'gradient',
      preview: 'radial-gradient(60% 80% at 10% 10%, #60a5fa1f, #0000 60%), radial-gradient(50% 60% at 90% 20%, #8b5cf61f, #0000 60%), linear-gradient(180deg, #0a0a0f 0%, #121218 100%)',
      fontFamily: 'inter'
    },
    {
      id: 'cosmic-aurora',
      name: 'Cosmic Aurora',
      description: 'Northern lights inspired with green and teal gradients',
      type: 'gradient',
      preview: 'radial-gradient(60% 80% at 20% 30%, #10b98120, #0000 60%), radial-gradient(50% 60% at 80% 10%, #06b6d420, #0000 60%), linear-gradient(180deg, #0f172a 0%, #1e293b 100%)',
      fontFamily: 'poppins'
    },
    {
      id: 'sunset-horizon',
      name: 'Sunset Horizon',
      description: 'Warm sunset colors with orange and pink tones',
      type: 'gradient',
      preview: 'radial-gradient(60% 80% at 10% 70%, #f9731620, #0000 60%), radial-gradient(50% 60% at 90% 30%, #ec489920, #0000 60%), linear-gradient(180deg, #1a1a2e 0%, #16213e 100%)',
      fontFamily: 'roboto'
    },
    {
      id: 'forest-depths',
      name: 'Forest Depths',
      description: 'Deep forest theme with emerald and jade accents',
      type: 'gradient',
      preview: 'radial-gradient(60% 80% at 30% 20%, #059f4620, #0000 60%), radial-gradient(50% 60% at 70% 80%, #047c3a20, #0000 60%), linear-gradient(180deg, #0f1419 0%, #1a2332 100%)',
      fontFamily: 'system'
    },
    {
      id: 'minimal-dark',
      name: 'Minimal Dark',
      description: 'Clean minimal dark theme with subtle gradients',
      type: 'gradient',
      preview: 'linear-gradient(135deg, #1f2937 0%, #111827 100%)',
      fontFamily: 'inter'
    },
    {
      id: 'ocean-depths',
      name: 'Ocean Depths',
      description: 'Deep mystical waters with purple and indigo depths',
      type: 'gradient',
      preview: 'radial-gradient(50% 60% at 20% 30%, #8b5cf620, #0000 70%), radial-gradient(40% 50% at 80% 20%, #a78bfa20, #0000 60%), linear-gradient(140deg, #1a0c26 0%, #3b1e29 100%)',
      fontFamily: 'poppins'
    },
    {
      id: 'cherry-blossom',
      name: 'Cherry Blossom',
      description: 'Soft pink and purple spring theme',
      type: 'gradient',
      preview: 'radial-gradient(60% 70% at 25% 25%, #ec489920, #0000 65%), radial-gradient(50% 60% at 75% 15%, #a855f720, #0000 70%), linear-gradient(130deg, #1f1729 0%, #2d1b3d 100%)',
      fontFamily: 'poppins'
    },
    {
      id: 'arctic-frost',
      name: 'Arctic Frost',
      description: 'Cool arctic with teal and mint ice accents',
      type: 'gradient',
      preview: 'radial-gradient(40% 50% at 30% 20%, #14b8a615, #0000 70%), radial-gradient(60% 40% at 70% 80%, #5eead415, #0000 60%), linear-gradient(155deg, #0f1b1a 0%, #2d4a42 100%)',
      fontFamily: 'inter'
    },
    {
      id: 'volcanic-ember',
      name: 'Volcanic Ember',
      description: 'Fiery volcanic theme with red and orange embers',
      type: 'gradient',
      preview: 'radial-gradient(60% 80% at 30% 20%, #dc262620, #0000 60%), radial-gradient(50% 60% at 80% 40%, #ea580c20, #0000 60%), linear-gradient(140deg, #1a0f0f 0%, #2d1b1b 100%)',
      fontFamily: 'roboto'
    },
    {
      id: 'neon-cyberpunk',
      name: 'Neon Cyberpunk',
      description: 'Futuristic cyberpunk with neon pink and cyan',
      type: 'gradient',
      preview: 'radial-gradient(60% 50% at 30% 20%, #ec489920, #0000 65%), radial-gradient(40% 60% at 70% 80%, #06b6d420, #0000 70%), linear-gradient(135deg, #0a0a0f 0%, #2a1a2a 100%)',
      fontFamily: 'jetbrains'
    },
    {
      id: 'orange-warm',
      name: 'Orange Warm',
      description: 'Warm orange theme with cozy earth tones',
      type: 'gradient',
      preview: 'radial-gradient(60% 80% at 20% 30%, #f9731620, #0000 60%), radial-gradient(50% 60% at 80% 10%, #ea580c20, #0000 60%), linear-gradient(180deg, #2d1b1b 0%, #451a03 100%)',
      fontFamily: 'roboto'
    },
    {
      id: 'brown-earth',
      name: 'Brown Earth',
      description: 'Earthy brown theme with natural tones',
      type: 'gradient',
      preview: 'radial-gradient(60% 80% at 20% 30%, #92400e20, #0000 60%), radial-gradient(50% 60% at 80% 10%, #78350f20, #0000 60%), linear-gradient(180deg, #3c2415 0%, #451a03 100%)',
      fontFamily: 'system'
    },
    {
      id: 'royal-purple',
      name: 'Royal Purple',
      description: 'Elegant purple and lavender with gold accents',
      type: 'gradient',
      preview: 'radial-gradient(60% 80% at 20% 30%, #8b5cf620, #0000 60%), radial-gradient(50% 60% at 80% 10%, #a855f720, #0000 60%), linear-gradient(180deg, #1e1b3a 0%, #2d1b69 100%)',
      fontFamily: 'poppins'
    },
    {
      id: 'golden-honey',
      name: 'Golden Honey',
      description: 'Warm golden yellows with amber and bronze accents',
      type: 'gradient',
      preview: 'radial-gradient(60% 80% at 20% 30%, #f59e0b20, #0000 60%), radial-gradient(50% 60% at 80% 10%, #d9770620, #0000 60%), linear-gradient(180deg, #3a2817 0%, #451a03 100%)',
      fontFamily: 'roboto'
    },
    {
      id: 'mint-sage',
      name: 'Mint Sage',
      description: 'Fresh mint and sage greens with earthy undertones',
      type: 'gradient',
      preview: 'radial-gradient(60% 80% at 20% 30%, #10b98120, #0000 60%), radial-gradient(50% 60% at 80% 10%, #6ee7b720, #0000 60%), linear-gradient(180deg, #1e2e23 0%, #0f2027 100%)',
      fontFamily: 'inter'
    },
    {
      id: 'crimson-fire',
      name: 'Crimson Fire',
      description: 'Bold red with deep crimson and rose gold accents',
      type: 'gradient',
      preview: 'radial-gradient(60% 80% at 20% 30%, #dc262620, #0000 60%), radial-gradient(50% 60% at 80% 10%, #ef444420, #0000 60%), linear-gradient(180deg, #3c1518 0%, #220a0c 100%)',
      fontFamily: 'roboto'
    }
  ];



  const curatedWallpapers = moreWallpapers();

  // One tile grid, used for both the Gradients and Photos sections.
  const renderWallpaperGrid = (list) => (
    <div style={{
      display: 'grid',
      gridTemplateColumns: 'repeat(var(--settings-gallery-columns, 5), minmax(0, 1fr))',
      gap: '10px',
      marginBottom: '8px'
    }}>
      {list.map(wallpaper => (
        <div
          key={wallpaper.id}
          onClick={() => onWallpaperUrlChange(wallpaper.url)}
          style={{
            position: 'relative',
            aspectRatio: '16/9',
            borderRadius: '8px',
            overflow: 'hidden',
            cursor: 'pointer',
            border: wallpaperUrl === wallpaper.url ? '3px solid #34C759' : '2px solid rgba(255, 255, 255, 0.1)',
            transition: 'all 0.2s ease',
            backgroundImage: `url(${wallpaper.thumbnail})`,
            backgroundSize: 'cover',
            backgroundPosition: 'center'
          }}
          onMouseEnter={(e) => {
            if (wallpaperUrl !== wallpaper.url) {
              e.currentTarget.style.borderColor = 'rgba(52, 199, 89, 0.5)';
              e.currentTarget.style.transform = 'scale(1.05)';
            }
          }}
          onMouseLeave={(e) => {
            if (wallpaperUrl !== wallpaper.url) {
              e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.1)';
              e.currentTarget.style.transform = 'scale(1)';
            }
          }}
        >
          {wallpaperUrl === wallpaper.url && (
            <div style={{
              position: 'absolute',
              top: '4px',
              right: '4px',
              background: '#34C759',
              borderRadius: '50%',
              width: '20px',
              height: '20px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 'var(--font-sm)',
              color: '#fff'
            }}>
              ✓
            </div>
          )}
          <div style={{
            position: 'absolute',
            bottom: 0,
            left: 0,
            right: 0,
            background: 'linear-gradient(to top, rgba(0,0,0,0.7), transparent)',
            padding: '6px 8px',
            fontSize: 'var(--font-xs)',
            color: '#fff',
            fontWeight: '500'
          }}>
            {wallpaper.name}
          </div>
        </div>
      ))}
    </div>
  );



  // Themes and wallpaper are two modes of the same "background" choice
  const bgMode = wallpaperEnabled ? 'wallpaper' : selectedTheme === 'solid-color' ? 'solid' : 'theme';
  const gradientThemes = themes.filter(t => t.type !== 'wallpaper');

  const selectBackgroundMode = (mode) => {
    if (mode === 'wallpaper') {
      onWallpaperEnabledChange(true);
      onThemeChange('wallpaper-custom');
    } else {
      onWallpaperEnabledChange(false);
      onThemeChange(mode === 'solid' ? 'solid-color' : lastGradient || gradientThemes[0].id);
    }
  };

  return (
    <div style={{ padding: '16px 0' }}>
      <h4 style={{
        margin: '0 0 16px 0',
        color: 'var(--settings-text, #e5e7eb)',
        fontSize: 'var(--font-2xl)',
        fontWeight: '600'
      }}>
        {t('st.tab.appearance')}
      </h4>
      <p style={{
        margin: '0 0 16px 0',
        color: 'var(--settings-muted, #9ca3af)',
        fontSize: 'var(--font-base)',
        lineHeight: '1.5'
      }}>
        {t('ap.intro')}
      </p>

      {/* Background mode toggle — themes vs. wallpaper */}
      <div style={{
        display: 'inline-flex',
        gap: '4px',
        padding: '4px',
        background: 'var(--settings-surface, rgba(255, 255, 255, 0.04))',
        border: '1px solid var(--settings-line, rgba(255, 255, 255, 0.08))',
        borderRadius: '12px',
        marginBottom: '20px'
      }}>
        {[
          { id: 'theme', label: `🎨 ${t('ap.gradientThemes')}` },
          { id: 'solid', label: t('ap.solidColor') },
          { id: 'wallpaper', label: `🖼️ ${t('ap.wallpaper')}` }
        ].map(({ id, label }) => {
          const active = bgMode === id;
          return (
            <button
              key={id}
              onClick={() => selectBackgroundMode(id)}
              style={{
                padding: '7px 16px',
                borderRadius: '9px',
                border: 'none',
                cursor: 'pointer',
                fontSize: 'var(--font-sm)',
                fontWeight: '600',
                background: active ? 'rgba(52, 199, 89, 0.18)' : 'transparent',
                color: active ? '#34C759' : 'rgba(255,255,255,0.55)',
                transition: 'all 0.15s ease'
              }}
              onMouseEnter={(e) => { if (!active) e.currentTarget.style.color = '#e5e7eb'; }}
              onMouseLeave={(e) => { if (!active) e.currentTarget.style.color = 'rgba(255,255,255,0.55)'; }}
            >
              {label}
            </button>
          );
        })}
      </div>

      {bgMode === 'solid' && (
        <label style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20 }}>
          {t('ap.solidColor')}
          <input type="color" value={solidColor} onChange={event => {
            const value = event.target.value;
            setSolidColor(value);
            saveBackgroundColor(value);
          }} />
          <code>{solidColor.toUpperCase()}</code>
        </label>
      )}

      {bgMode === 'theme' && (
      <>
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(var(--settings-gallery-columns, 4), minmax(0, 1fr))',
        gap: '8px'
      }}>
        {gradientThemes.slice(0, showAllThemes ? gradientThemes.length : 8).map((theme) => {
          const themeFontFamily = fontFamilies.find(f => f.id === theme.fontFamily);
          const isWallpaperTheme = theme.type === 'wallpaper';
          const isSelected = selectedTheme === theme.id;

          return (
            <div
              key={theme.id}
              onClick={() => {
                setLastGradient(theme.id);
                onWallpaperEnabledChange(false);
                onThemeChange(theme.id);
              }}
              style={{
                background: 'var(--settings-hover, rgba(255, 255, 255, 0.05))',
                border: isSelected
                  ? '2px solid #34C759'
                  : '1px solid var(--settings-line, rgba(255, 255, 255, 0.1))',
                borderRadius: '12px',
                padding: '12px',
                cursor: 'pointer',
                transition: 'all 0.2s ease',
                backdropFilter: 'blur(10px)',
                position: 'relative',
                overflow: 'hidden'
              }}
              onMouseEnter={(e) => {
                if (!isSelected) {
                  e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.3)';
                  e.currentTarget.style.transform = 'translateY(-2px)';
                  e.currentTarget.style.boxShadow = '0 8px 32px rgba(0, 0, 0, 0.3)';
                }
              }}
              onMouseLeave={(e) => {
                if (!isSelected) {
                  e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.1)';
                  e.currentTarget.style.transform = 'translateY(0)';
                  e.currentTarget.style.boxShadow = 'none';
                }
              }}
            >
              <div style={{
                width: '100%',
                height: '50px',
                background: isWallpaperTheme ? '#1a1a1a' : theme.preview,
                borderRadius: '8px',
                marginBottom: '8px',
                border: '1px solid var(--settings-line, rgba(255, 255, 255, 0.1))',
                position: 'relative',
                overflow: 'hidden',
                ...(isWallpaperTheme && wallpaperUrl ? {
                  backgroundImage: `url(${wallpaperUrl})`,
                  backgroundSize: 'cover',
                  backgroundPosition: 'center'
                } : {})
              }}>
                {isWallpaperTheme && (
                  <div style={{
                    position: 'absolute',
                    top: '50%',
                    left: '50%',
                    transform: 'translate(-50%, -50%)',
                    color: 'white',
                    fontSize: 'var(--font-3xl)',
                    textShadow: '0 2px 4px rgba(0,0,0,0.5)'
                  }}>
                    🖼️
                  </div>
                )}
                {isSelected && (
                  <div style={{
                    position: 'absolute',
                    top: '4px',
                    right: '4px',
                    width: '18px',
                    height: '18px',
                    background: '#34C759',
                    borderRadius: '50%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: 'white',
                    fontSize: 'var(--font-xs)',
                    fontWeight: '600'
                  }}>
                    ✓
                  </div>
                )}
              </div>

              <div>
                <h5 style={{
                  margin: '0 0 2px 0',
                  color: 'var(--settings-text, #e5e7eb)',
                  fontSize: 'var(--font-md)',
                  fontWeight: '600',
                  lineHeight: '1.2'
                }}>
                  {theme.name}
                </h5>
                <p style={{
                  margin: '0',
                  color: 'var(--settings-muted, #9ca3af)',
                  fontSize: 'var(--font-xs)',
                  lineHeight: '1.3'
                }}>
                  {theme.description}
                </p>
                {themeFontFamily && (
                  <p style={{
                    margin: '2px 0 0 0',
                    color: '#6b7280',
                    fontSize: 'var(--font-xs)',
                    fontFamily: themeFontFamily.family,
                    fontStyle: 'italic'
                  }}>
                    {themeFontFamily.name}
                  </p>
                )}
              </div>

              {isSelected && (
                <div style={{
                  position: 'absolute',
                  top: '0',
                  left: '0',
                  right: '0',
                  bottom: '0',
                  background: 'rgba(52, 199, 89, 0.1)',
                  borderRadius: '10px',
                  pointerEvents: 'none'
                }} />
              )}
            </div>
          );
        })}
      </div>

      {gradientThemes.length > 8 && (
      <div style={{ display: 'flex', justifyContent: 'center', marginTop: '16px' }}>
        <button
          onClick={() => setShowAllThemes(!showAllThemes)}
          style={{
            background: 'var(--settings-hover, rgba(255, 255, 255, 0.05))',
            border: '1px solid var(--settings-line, rgba(255, 255, 255, 0.1))',
            borderRadius: '20px',
            padding: '8px 24px',
            color: 'var(--settings-text, #e5e7eb)',
            fontSize: 'var(--font-sm)',
            fontWeight: '600',
            cursor: 'pointer',
            transition: 'all 0.2s ease'
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.background = 'rgba(255, 255, 255, 0.1)';
            e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.2)';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = 'rgba(255, 255, 255, 0.05)';
            e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.1)';
          }}
        >
          {showAllThemes ? t('ap.showLess') : t('ap.showAll', { n: gradientThemes.length })}
        </button>
      </div>
      )}
      </>
      )}

      {bgMode === 'wallpaper' && (
        <div>
          <>
            {/* Curated Wallpaper Gallery */}
            <div style={{ marginBottom: '20px' }}>
              <label style={{
                display: 'block',
                color: 'var(--settings-text, #e5e7eb)',
                fontWeight: '500',
                marginBottom: '12px',
                fontSize: 'var(--font-base)'
              }}>
                {t('ap.chooseWallpaper')}
              </label>
              <div style={{ color: 'var(--settings-muted, #9ca3af)', fontSize: 'var(--font-xs)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '8px' }}>
                {t('ap.featured')}
              </div>
              {renderWallpaperGrid(FEATURED_WALLPAPERS)}
              <div style={{ color: 'var(--settings-muted, #9ca3af)', fontSize: 'var(--font-xs)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em', margin: '16px 0 8px' }}>
                {t('ap.morePhotos')}
              </div>
              {renderWallpaperGrid(curatedWallpapers)}
              <div style={{
                fontSize: 'var(--font-xs)',
                color: 'var(--settings-muted, rgba(255, 255, 255, 0.4))',
                marginTop: '6px'
              }}>
                {t('ap.clickToSet')}
              </div>
            </div>

            {/* Wallpaper URL Input */}
            <div style={{ marginBottom: '16px' }}>
              <label style={{
                display: 'block',
                color: 'var(--settings-text, #e5e7eb)',
                fontWeight: '500',
                marginBottom: '8px',
                fontSize: 'var(--font-base)'
              }}>
                {t('ap.customUrl')}
              </label>
              <input
                type="url"
                value={wallpaperUrl}
                onChange={(e) => onWallpaperUrlChange(e.target.value)}
                placeholder="https://source.unsplash.com/1920x1080/?nature"
                style={{
                  width: '100%',
                  padding: '12px 14px',
                  background: 'var(--settings-hover, rgba(255, 255, 255, 0.05))',
                  border: '1px solid var(--settings-line, rgba(255, 255, 255, 0.1))',
                  borderRadius: '10px',
                  color: 'var(--settings-text, #e5e7eb)',
                  fontSize: 'var(--font-base)',
                  outline: 'none',
                  transition: 'all 0.2s ease'
                }}
                onFocus={(e) => {
                  e.target.style.borderColor = 'rgba(52, 199, 89, 0.4)';
                  e.target.style.background = 'rgba(255, 255, 255, 0.08)';
                }}
                onBlur={(e) => {
                  e.target.style.borderColor = 'rgba(255, 255, 255, 0.1)';
                  e.target.style.background = 'rgba(255, 255, 255, 0.05)';
                }}
              />
              <div style={{
                fontSize: 'var(--font-xs)',
                color: 'var(--settings-muted, rgba(255, 255, 255, 0.4))',
                marginTop: '6px'
              }}>
                {t('ap.tryUrl', { example: 'source.unsplash.com/1920x1080/?nature' })}
              </div>
            </div>

            {/* Intelligent Auto-Change Toggle */}
            <div style={{ marginBottom: '24px' }}>
              <label style={{
                display: 'flex',
                alignItems: 'center',
                gap: '12px',
                padding: '12px 16px',
                background: 'var(--settings-surface, rgba(255,255,255,0.03))',
                borderRadius: '12px',
                cursor: 'pointer',
                border: '1px solid var(--settings-line, rgba(255,255,255,0.04))',
                transition: 'all 0.2s',
                color: 'var(--settings-text, #e5e7eb)'
              }}
                onMouseEnter={e => e.currentTarget.style.borderColor = 'rgba(52, 199, 89, 0.4)'}
                onMouseLeave={e => e.currentTarget.style.borderColor = 'rgba(255,255,255,0.04)'}
              >
                <input
                  type="checkbox"
                  checked={wallpaperAutoRotate}
                  onChange={(e) => onWallpaperAutoRotateChange(e.target.checked)}
                  style={{ width: '18px', height: '18px', accentColor: '#34C759' }}
                />
                <div>
                  <div style={{ fontWeight: '500', fontSize: 'var(--font-base)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span>✨ {t('ap.autoChange')}</span>
                  </div>
                  <div style={{ fontSize: 'var(--font-xs)', opacity: 0.6, marginTop: '2px' }}>
                    {t('ap.autoChangeHint')}
                  </div>
                </div>
              </label>
            </div>

            {/* Unsplash — collapsible search + API key */}
            <div style={{ marginBottom: '16px' }}>
              <button
                onClick={() => setShowUnsplash(s => !s)}
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '11px 14px',
                  background: 'var(--settings-surface, rgba(255, 255, 255, 0.04))',
                  border: '1px solid var(--settings-line, rgba(255, 255, 255, 0.1))',
                  borderRadius: '10px',
                  color: 'var(--settings-text, #e5e7eb)',
                  fontSize: 'var(--font-base)',
                  fontWeight: '500',
                  cursor: 'pointer',
                  transition: 'border-color 0.2s ease'
                }}
              >
                <span>
                  🔍 {t('ap.searchUnsplash')}
                  {unsplashApiKey
                    ? <span style={{ color: '#34C759', fontSize: 'var(--font-xs)', marginLeft: 8 }}>{t('ap.connected')}</span>
                    : <span style={{ color: 'var(--settings-muted, rgba(255,255,255,0.4))', fontSize: 'var(--font-xs)', marginLeft: 8 }}>{t('ap.connectToEnable')}</span>}
                </span>
                <span style={{
                  transform: showUnsplash ? 'rotate(180deg)' : 'rotate(0deg)',
                  transition: 'transform 0.2s ease',
                  color: 'var(--settings-muted, rgba(255,255,255,0.5))',
                  fontSize: 'var(--font-sm)'
                }}>▾</span>
              </button>

              {showUnsplash && !unsplashApiKey && (
                <div style={{ marginTop: '10px' }}>
                  <input
                    type="password"
                    value={unsplashApiKey}
                    onChange={(e) => onUnsplashApiKeyChange(e.target.value)}
                    placeholder={t('ap.pasteKey')}
                    style={{
                      width: '100%',
                      padding: '12px 14px',
                      background: 'var(--settings-hover, rgba(255, 255, 255, 0.05))',
                      border: '1px solid var(--settings-line, rgba(255, 255, 255, 0.1))',
                      borderRadius: '10px',
                      color: 'var(--settings-text, #e5e7eb)',
                      fontSize: 'var(--font-base)',
                      outline: 'none',
                      transition: 'all 0.2s ease'
                    }}
                    onFocus={(e) => {
                      e.target.style.borderColor = 'rgba(52, 199, 89, 0.4)';
                      e.target.style.background = 'rgba(255, 255, 255, 0.08)';
                    }}
                    onBlur={(e) => {
                      e.target.style.borderColor = 'rgba(255, 255, 255, 0.1)';
                      e.target.style.background = 'rgba(255, 255, 255, 0.05)';
                    }}
                  />
                  <div style={{
                    fontSize: 'var(--font-xs)',
                    color: 'var(--settings-muted, rgba(255, 255, 255, 0.4))',
                    marginTop: '6px'
                  }}>
                    {(() => {
                      const [before, after = ''] = t('ap.getKey').split('{link}');
                      return (
                        <>
                          {before}<a href="https://unsplash.com/developers" target="_blank" rel="noopener noreferrer" style={{ color: '#60a5fa', textDecoration: 'underline' }}>unsplash.com/developers</a>{after}
                        </>
                      );
                    })()}
                  </div>
                </div>
              )}
            </div>

            {/* Unsplash Search results */}
            {showUnsplash && unsplashApiKey && (
              <div style={{ marginBottom: '20px' }}>
                <label style={{
                  display: 'block',
                  color: 'var(--settings-text, #e5e7eb)',
                  fontWeight: '500',
                  marginBottom: '12px',
                  fontSize: 'var(--font-base)'
                }}>
                  {t('ap.searchWallpapers')}
                </label>
                <div style={{ display: 'flex', gap: '8px', marginBottom: '12px' }}>
                  <input
                    type="text"
                    value={unsplashSearchQuery}
                    onChange={(e) => setUnsplashSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        searchUnsplash(unsplashSearchQuery);
                      }
                    }}
                    placeholder={t('ap.searchPlaceholder')}
                    style={{
                      flex: 1,
                      padding: '12px 14px',
                      background: 'var(--settings-hover, rgba(255, 255, 255, 0.05))',
                      border: '1px solid var(--settings-line, rgba(255, 255, 255, 0.1))',
                      borderRadius: '10px',
                      color: 'var(--settings-text, #e5e7eb)',
                      fontSize: 'var(--font-base)',
                      outline: 'none',
                      transition: 'all 0.2s ease'
                    }}
                    onFocus={(e) => {
                      e.target.style.borderColor = 'rgba(96, 165, 250, 0.4)';
                      e.target.style.background = 'rgba(255, 255, 255, 0.08)';
                    }}
                    onBlur={(e) => {
                      e.target.style.borderColor = 'rgba(255, 255, 255, 0.1)';
                      e.target.style.background = 'rgba(255, 255, 255, 0.05)';
                    }}
                  />
                  <button
                    onClick={() => searchUnsplash(unsplashSearchQuery)}
                    disabled={unsplashLoading}
                    style={{
                      padding: '12px 20px',
                      background: unsplashLoading ? 'rgba(96, 165, 250, 0.3)' : 'rgba(96, 165, 250, 0.2)',
                      border: '1px solid rgba(96, 165, 250, 0.4)',
                      borderRadius: '10px',
                      color: '#60a5fa',
                      fontSize: 'var(--font-base)',
                      fontWeight: '600',
                      cursor: unsplashLoading ? 'not-allowed' : 'pointer',
                      transition: 'all 0.2s ease',
                      whiteSpace: 'nowrap'
                    }}
                    onMouseEnter={(e) => {
                      if (!unsplashLoading) {
                        e.currentTarget.style.background = 'rgba(96, 165, 250, 0.3)';
                      }
                    }}
                    onMouseLeave={(e) => {
                      if (!unsplashLoading) {
                        e.currentTarget.style.background = 'rgba(96, 165, 250, 0.2)';
                      }
                    }}
                  >
                    {unsplashLoading ? t('ap.searching') : t('ap.search')}
                  </button>
                </div>

                {/* Error Message */}
                {unsplashError && (
                  <div style={{
                    padding: '10px 14px',
                    background: 'rgba(239, 68, 68, 0.1)',
                    border: '1px solid rgba(239, 68, 68, 0.2)',
                    borderRadius: '8px',
                    color: '#f87171',
                    fontSize: 'var(--font-sm)',
                    marginBottom: '12px'
                  }}>
                    {unsplashError}
                  </div>
                )}

                {/* Search Results Grid */}
                {unsplashResults.length > 0 && (
                  <div style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(var(--settings-gallery-columns, 4), minmax(0, 1fr))',
                    gap: '10px'
                  }}>
                    {unsplashResults.map(photo => (
                      <div
                        key={photo.id}
                        onClick={() => {
                          onWallpaperUrlChange(photo.urls.full);
                          setUnsplashResults([]);
                          setUnsplashSearchQuery('');
                        }}
                        style={{
                          position: 'relative',
                          aspectRatio: '16/9',
                          borderRadius: '8px',
                          overflow: 'hidden',
                          cursor: 'pointer',
                          border: wallpaperUrl === photo.urls.full ? '3px solid #34C759' : '2px solid rgba(255, 255, 255, 0.1)',
                          transition: 'all 0.2s ease',
                          backgroundImage: `url(${photo.urls.small})`,
                          backgroundSize: 'cover',
                          backgroundPosition: 'center'
                        }}
                        onMouseEnter={(e) => {
                          if (wallpaperUrl !== photo.urls.full) {
                            e.currentTarget.style.borderColor = 'rgba(96, 165, 250, 0.5)';
                            e.currentTarget.style.transform = 'scale(1.03)';
                          }
                        }}
                        onMouseLeave={(e) => {
                          if (wallpaperUrl !== photo.urls.full) {
                            e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.1)';
                            e.currentTarget.style.transform = 'scale(1)';
                          }
                        }}
                      >
                        {wallpaperUrl === photo.urls.full && (
                          <div style={{
                            position: 'absolute',
                            top: '4px',
                            right: '4px',
                            background: '#34C759',
                            borderRadius: '50%',
                            width: '20px',
                            height: '20px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: 'var(--font-sm)',
                            color: '#fff'
                          }}>
                            ✓
                          </div>
                        )}
                        <div style={{
                          position: 'absolute',
                          bottom: 0,
                          left: 0,
                          right: 0,
                          background: 'linear-gradient(to top, rgba(0,0,0,0.8), transparent)',
                          padding: '20px 8px 6px 8px',
                          fontSize: 'var(--font-xs)',
                          color: '#fff'
                        }}>
                          <div style={{ fontWeight: '500', marginBottom: '2px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {photo.alt_description || t('ap.untitled')}
                          </div>
                          <div style={{ opacity: 0.7, fontSize: '10px' }}>
                            {t('ap.by', { name: photo.user?.name || t('ap.unknown') })}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div style={{
                  fontSize: 'var(--font-xs)',
                  color: 'var(--settings-muted, rgba(255, 255, 255, 0.4))',
                  marginTop: '8px'
                }}>
                  {t('ap.searchHelp')}
                </div>
              </div>
            )}

            {/* Live preview paired with the opacity control */}
            <div style={{
              padding: '16px',
              background: 'var(--settings-surface, rgba(255, 255, 255, 0.03))',
              borderRadius: '12px',
              border: '1px solid var(--settings-line, rgba(255, 255, 255, 0.08))'
            }}>
              <div style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: '10px'
              }}>
                <span style={{ fontSize: 'var(--font-sm)', color: 'var(--settings-muted, rgba(255,255,255,0.6))', fontWeight: '500' }}>
                  {t('ap.preview')}
                </span>
                <span style={{ fontSize: 'var(--font-sm)', color: '#34C759', fontWeight: '600' }}>
                  {t('ap.opacity', { n: Math.round(wallpaperOpacity * 100) })}
                </span>
              </div>

              <div style={{
                position: 'relative',
                height: '140px',
                borderRadius: '8px',
                overflow: 'hidden',
                background: '#0a0a0f',
                marginBottom: '14px'
              }}>
                <div style={{
                  position: 'absolute',
                  inset: 0,
                  backgroundImage: `url(${wallpaperUrl})`,
                  backgroundSize: 'cover',
                  backgroundPosition: 'center',
                  opacity: wallpaperOpacity
                }} />
                <div style={{
                  position: 'absolute',
                  inset: 0,
                  backdropFilter: 'blur(8px)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#fff',
                  fontSize: 'var(--font-base)',
                  fontWeight: '500'
                }}>
                  {t('ap.dashboardPreview')}
                </div>
              </div>

              <label style={{
                display: 'block',
                color: 'var(--settings-muted, #9ca3af)',
                fontSize: 'var(--font-sm)',
                fontWeight: '500',
                marginBottom: '8px'
              }}>
                {t('ap.bgOpacity')}
              </label>
              <input
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={wallpaperOpacity}
                onChange={(e) => onWallpaperOpacityChange(parseFloat(e.target.value))}
                style={{
                  width: '100%',
                  height: '6px',
                  borderRadius: '3px',
                  background: `linear-gradient(to right, #34C759 0%, #34C759 ${wallpaperOpacity * 100}%, rgba(255, 255, 255, 0.1) ${wallpaperOpacity * 100}%, rgba(255, 255, 255, 0.1) 100%)`,
                  outline: 'none',
                  WebkitAppearance: 'none',
                  appearance: 'none'
                }}
              />
              <div style={{
                fontSize: 'var(--font-xs)',
                color: 'var(--settings-muted, rgba(255, 255, 255, 0.4))',
                marginTop: '6px'
              }}>
                {t('ap.opacityHint')}
              </div>
            </div>
          </>
        </div>
      )}

      {/* Typography */}
      <div style={{ marginTop: '32px' }}>
        <h5 style={{
          margin: '0 0 16px 0',
          color: 'var(--settings-text, #e5e7eb)',
          fontSize: 'var(--font-lg)',
          fontWeight: '600'
        }}>
          {t('ap.typography')}
        </h5>

        <p style={{
          margin: '0 0 20px 0',
          fontSize: 'var(--font-base)',
          color: 'var(--text-secondary)',
          lineHeight: '1.5'
        }}>
          {t('ap.typographyIntro')}
        </p>

        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))',
          gap: '20px',
          alignItems: 'start'
        }}>
          <div>
            <label style={{
              display: 'block',
              marginBottom: '8px',
              color: 'var(--settings-muted, #9ca3af)',
              fontSize: 'var(--font-base)',
              fontWeight: '500'
            }}>
              {t('ap.fontFamily')}
            </label>
            <FontFamilyDropdown
              fontFamily={fontFamily}
              onFontFamilyChange={onFontFamilyChange}
            />
          </div>

          <div>
            <label style={{
              display: 'block',
              marginBottom: '8px',
              color: 'var(--settings-muted, #9ca3af)',
              fontSize: 'var(--font-base)',
              fontWeight: '500'
            }}>
              {t('ap.fontSize')}
            </label>
            <FontSizeDropdown
              fontSize={fontSize}
              onFontSizeChange={onFontSizeChange}
            />
          </div>
        </div>
      </div>

      <div style={{
        marginTop: '32px',
        padding: '12px',
        background: 'var(--bg-tertiary)',
        borderRadius: '8px',
        border: '1px solid var(--border-primary)'
      }}>
        <div style={{
          fontSize: 'var(--font-sm)',
          color: 'var(--text-secondary)',
          lineHeight: '1.5'
        }}>
          <strong style={{ color: 'var(--text-primary)' }}>💡 {t('ap.tip')}</strong> {t('ap.tipText')}
        </div>
      </div>
    </div>
  );
};

export default ThemesTab;