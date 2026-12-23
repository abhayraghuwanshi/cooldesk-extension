import { useT } from '../../../shared/i18n';
import { GlassNote } from '../../dock/GlassNote';
import { Card, SectionHeader, SettingRow, SmallBtn, Toggle } from '../SettingsUI';

const PALETTES = [
  // Colorless, like the macOS Dock: translucent, light or dark with the system.
  { name: 'Glass', shelf: 'glass', tile: 'glass' },
  { name: 'Midnight', shelf: '#121420', tile: '#202332' },
  { name: 'Charcoal', shelf: '#191716', tile: '#393431' },
  { name: 'Forest', shelf: '#14251e', tile: '#304c3c' },
  { name: 'Plum', shelf: '#261b2b', tile: '#51364f' },
  { name: 'Sand', shelf: '#453d31', tile: '#e4d5bb' },
];

const Range = ({ label, value, text, onChange, ...range }) => (
  <SettingRow label={label} right={(
    <div className="st-range-row">
      <input type="range" className="st-range" value={value} aria-label={label}
        onChange={e => onChange(Number(e.target.value))} {...range} />
      <output>{text}</output>
    </div>
  )} />
);

/** Look and behavior of the dock bar. `onChange` takes a dock_set_preferences patch. */
export function DockOptions({ bar = {}, onChange }) {
  const t = useT();
  const shelf = (bar.backgroundColor || '#121420').toLowerCase();
  const tile = (bar.itemColor || '#202332').toLowerCase();
  const glass = shelf === 'glass';
  const style = bar.itemStyle || 'labels';
  const magnification = bar.magnification ?? 1;
  const size = bar.size ?? 72;
  const colors = [
    ['Dock color', 'background_color', shelf],
    ['Item color', 'item_color', tile],
    ['Text color', 'text_color', bar.textColor || (tile === '#e4d5bb' ? '#392a21' : '#ffffff')],
  ];

  return (
    <section>
      <SectionHeader title={t('st.dockOptions')} />
      <Card>
        <div className="st-swatches" role="group" aria-label="Dock colors">
          {PALETTES.map(p => (
            <button key={p.name} type="button" aria-pressed={p.shelf === shelf && p.tile === tile && !bar.textColor}
              onClick={() => onChange({ background_color: p.shelf, item_color: p.tile, text_color: 'auto' })}>
              <i className={p.shelf === 'glass' ? 'is-glass' : undefined} aria-hidden="true"
                style={p.shelf === 'glass' ? undefined : { backgroundColor: p.shelf, color: p.tile }} />
              {p.name}
            </button>
          ))}
        </div>
        {glass && <GlassNote className="st-note" />}
        {!glass && colors.map(([label, key, value]) => (
          <SettingRow key={key} label={label} right={(
            <>
              {key === 'text_color' && (
                <SmallBtn disabled={!bar.textColor} onClick={() => onChange({ text_color: 'auto' })}>Auto</SmallBtn>
              )}
              <input type="color" className="st-color" value={value} aria-label={label}
                onChange={e => onChange({ [key]: e.target.value })} />
            </>
          )} />
        ))}
        <SettingRow label="Style" right={(
          <div className="st-seg" role="radiogroup" aria-label="Dock style">
            {[['labels', 'Labels'], ['icons', 'Icons']].map(([id, label]) => (
              <button key={id} type="button" role="radio" aria-checked={style === id}
                onClick={() => onChange({ item_style: id })}>{label}</button>
            ))}
          </div>
        )} />
        <Range label={t('st.dockSize')} min="48" max="160" step="8" value={size} text={`${size}px`}
          onChange={v => onChange({ size: v })} />
        <Range label={t('st.dockMagnification')} min="0" max="3" step="1" value={magnification}
          text={[t('st.off'), t('st.small'), t('st.medium'), t('st.large')][magnification]}
          onChange={v => onChange({ magnification: v })} />
        {[
          ['st.autoHideDock', 'auto_hide', bar.autoHide !== false],
          ['st.animateDock', 'animate_opening', bar.animateOpening !== false],
          ['st.showDockIndicators', 'show_running_indicators', bar.showRunningIndicators !== false],
        ].map(([label, key, on]) => (
          <SettingRow key={key} label={t(label)} onClick={() => onChange({ [key]: !on })}
            right={<Toggle checked={on} label={t(label)} onChange={v => onChange({ [key]: v })} />} />
        ))}
      </Card>
    </section>
  );
}
