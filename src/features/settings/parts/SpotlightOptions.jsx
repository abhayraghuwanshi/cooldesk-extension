import { useState } from 'react';
import { HOME_SECTIONS, setHomeSections, useHomeSections } from '../../spotlight/homeSections';
import { useT } from '../../../shared/i18n';
import { Card, SectionHeader, SettingRow, Toggle } from '../SettingsUI';

/** What the spotlight shows around its search field before you type. */
export function SpotlightOptions() {
  const t = useT();
  const home = useHomeSections();
  const [failed, setFailed] = useState(false);
  const change = (patch) => {
    try {
      setHomeSections({ ...home, ...patch });
      setFailed(false);
    } catch {
      setFailed(true);
    }
  };
  const row = (key, label, hint, last) => (
    <SettingRow key={key} label={label} hint={hint} last={last} onClick={() => change({ [key]: !home[key] })}
      style={key === 'searchOnly' ? undefined : { paddingLeft: 28 }}
      right={<Toggle checked={home[key]} label={label} onChange={v => change({ [key]: v })} />} />
  );
  return (
    <section>
      <SectionHeader title={t('st.spotlightHome')} />
      <Card>
        {row('searchOnly', t('st.spotlightSearchOnly'), t('st.spotlightSearchOnlyHint'), home.searchOnly)}
        {!home.searchOnly && HOME_SECTIONS.map((key, i) =>
          row(key, t(`st.spotlightHome.${key}`), undefined, i === HOME_SECTIONS.length - 1))}
      </Card>
      {failed && <p className="st-ws-error" role="alert">{t('st.spotlightHomeError')}</p>}
    </section>
  );
}
