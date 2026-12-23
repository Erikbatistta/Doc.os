import { useState } from 'react';
import { AlertCircle, CheckCircle2, HardDrive, LockKeyhole, Save, Trash2 } from 'lucide-react';
import { Header } from '../components/layout/Header';
import { DEFAULT_SETTINGS, DocOsSettings, settingsStorage } from '../core/storage/settingsStorage';
import { historyStorage } from '../core/storage/historyStorage';
import { mappingStorage } from '../core/storage/mappingStorage';

function localStorageBytes(): number {
  let bytes = 0;
  try { for (let index = 0; index < localStorage.length; index += 1) { const key = localStorage.key(index) ?? ''; bytes += new Blob([key, localStorage.getItem(key) ?? '']).size; } } catch { return 0; }
  return bytes;
}
export function Settings() {
  const [settings, setSettings] = useState<DocOsSettings>(() => settingsStorage.get());
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [storageBytes, setStorageBytes] = useState(localStorageBytes());
  function update<K extends keyof DocOsSettings>(key: K, value: DocOsSettings[K]) { setSettings((current) => ({ ...current, [key]: value })); setSaved(false); }
  function save() {
    try { settingsStorage.save(settings); setSettings(settingsStorage.get()); setStorageBytes(localStorageBytes()); setSaved(true); setError(''); }
    catch { setError('Não foi possível salvar as preferências no armazenamento local.'); }
  }
  function clearLocalData() {
    if (!window.confirm('Remover todos os mapeamentos salvos, histórico e preferências deste navegador? Essa ação não pode ser desfeita.')) return;
    try {
      mappingStorage.clear(); historyStorage.clear(); settingsStorage.clear(); localStorage.clear();
      setSettings({ ...DEFAULT_SETTINGS }); setStorageBytes(0); setSaved(false); setError('');
    } catch { setError('O navegador não permitiu limpar todo o armazenamento local.'); }
  }
  return <><Header title="Configurações" description="Preferências persistidas localmente e controles de privacidade do DOC.OS." />
    <section className="settings-panel"><div className="settings-panel-heading"><div><div className="eyebrow cyan">MOTOR DE MAPEAMENTO</div><h3>Preferências de processamento</h3><p>Aplicadas ao iniciar uma nova interpretação ou processamento.</p></div></div>
      <label className="settings-field"><span><strong>Limiar de aprovação automática</strong><small>Correspondências abaixo do valor exigem confirmação manual.</small></span><div><input type="range" min="70" max="95" value={settings.autoApprovalThreshold} onChange={(e) => update('autoApprovalThreshold', Number(e.target.value))} /><output>{settings.autoApprovalThreshold}</output></div></label>
      <label className="settings-field"><span><strong>Padrão de nomenclatura</strong><small>Tokens: {'{template}'}, {'{column}'}, {'{row}'}</small></span><input value={settings.fileNamePattern} onChange={(e) => update('fileNamePattern', e.target.value)} /></label>
      <label className="settings-toggle"><input type="checkbox" checked={settings.includeAuditInBatchZip} onChange={(e) => update('includeAuditInBatchZip', e.target.checked)} /><span><strong>Incluir relatório de auditoria nos ZIPs de lote</strong><small>Controla o relatório consolidado adicionado ao pacote.</small></span></label>
      <button className="primary-button" onClick={save}>{saved ? <CheckCircle2 size={15} /> : <Save size={15} />}{saved ? 'Preferências salvas' : 'Salvar preferências'}</button>
    </section>
    <section className="settings-panel"><div className="settings-panel-heading"><div><div className="eyebrow cyan">PRIVACIDADE E SEGURANÇA LOCAL-FIRST</div><h3>Armazenamento neste navegador</h3><p>Arquivos selecionados são processados em memória. Mapeamentos, histórico e preferências ficam no armazenamento local.</p></div></div>
      <div className="settings-privacy-grid"><article><LockKeyhole size={18} /><strong>Processamento local</strong><span>Leitores, preenchimento, OCR e exportação rodam no dispositivo; não enviam arquivos para servidores.</span></article><article><HardDrive size={18} /><strong>{(storageBytes / 1024).toFixed(1)} KB</strong><span>Uso aproximado do localStorage. Não inclui cache PWA nem arquivos temporários em memória.</span></article></div>
      <div className="settings-clear"><div><strong>Limpar Todos os Dados Locais</strong><small>Remove biblioteca de mapeamentos, histórico e preferências salvas neste navegador.</small></div><button className="danger-button" onClick={clearLocalData}><Trash2 size={15} />Limpar dados</button></div>
    </section>
    {error && <div className="error-box"><AlertCircle size={16} />{error}</div>}
  </>;
}
