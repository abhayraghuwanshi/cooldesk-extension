import { useLayoutEffect, useRef, useState } from 'react';
import { CodeRain, SkyBackground } from './stagePieces';
import { getVibe, isStageLayout } from './overviewLayouts';
import { useLook } from './looks';
import { WidgetThemeContext } from '../../features/widgets/widgetTheme';
import './templateTheme.css';

// CSS variables don't cross iframe boundaries. Resolve the template once,
// including inherited app defaults, and publish only its public style tokens.
const tokens = [
    'sk-ink', 'sk-dim', 'sk-accent', 'sk-on', 'sk-display', 'sk-text', 'sk-mono',
    'sk-glass', 'sk-line', 'sk-radius', 'sk-pill', 'sk-shadow', 'sk-glow', 'sk-bw',
    'sk-wt', 'sk-ls', 'bg', 'surface-base', 'surface', 'fg', 'muted', 'faint',
    'card', 'sans', 'mono', 'radius', 'accent', 'good', 'bad',
];

// Frame content is always transparent. The outside material belongs only
// to the template and its portaled picker, never to the embedded document.
const material = ['block-fill', 'block-border', 'block-radius', 'block-shadow', 'block-filter'];
const properties = [...tokens, ...material];

// One backdrop for every layout. Custom backgrounds live on the new-tab
// wrapper, so native artwork (including animated canvases) can unmount.
function TemplateBackdrop({ layout, look }) {
    if (look) return <div className={`ocb-skin-bg skin-${look}`} aria-hidden="true"><i /></div>;
    const bg = getVibe(layout)?.stage?.bg;
    if (bg === 'sky') return <SkyBackground />;
    if (bg === 'coderain') return <CodeRain />;
    return bg ? <div className={`ostage-bg bg-${bg}`} aria-hidden="true"><i className="bg-layer" /></div> : null;
}

export function TemplateTheme({ layout, background, children }) {
    const look = useLook(layout);
    const root = useRef(null);
    const [theme, setTheme] = useState({ mode: 'dark', vars: {} });
    useLayoutEffect(() => {
        const element = root.current;
        let previous;
        function sync() {
            const css = getComputedStyle(element);
            const mode = css.getPropertyValue('--sk-mode').trim();
            const read = names => Object.fromEntries(names.map(name => ['--' + name, css.getPropertyValue('--' + name).trim()]));
            const vars = read(tokens);
            const preview = { ...vars, ...read(material) };
            if (previous?.mode === mode && properties.every(name => previous.preview['--' + name] === preview['--' + name])) return;
            previous = { mode, vars, preview, look };
            setTheme(previous);
        }
        sync();
        const observer = new MutationObserver(sync);
        for (let el = element; el; el = el.parentElement) {
            observer.observe(el, { attributes: true, attributeFilter: ['style', 'class', 'data-background'] });
        }
        window.addEventListener('resize', sync);
        return () => {
            observer.disconnect();
            window.removeEventListener('resize', sync);
        };
    }, [layout, look]);

    return (
        <div className="template-theme" ref={root} data-template={layout} data-background={background} data-tone={theme.mode}
            data-design={look ? undefined : layout} data-stage-layout={isStageLayout(layout) || undefined} data-skin={look || undefined}>
            {background === 'template' && <TemplateBackdrop layout={layout} look={look} />}
            <WidgetThemeContext.Provider value={theme}>{children}</WidgetThemeContext.Provider>
        </div>
    );
}
