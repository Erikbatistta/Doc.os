import { ChangeEvent, useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Download, HardDrive, LockKeyhole, Save, Trash2, Upload } from 'lucide-react';
import { Header } from '../components/layout/Header';
import { DEFAULT_SETTINGS, DocOsSettings, settingsStorage } from '../core/storage/settingsStorage';
import { historyStorage } from '../core/storage/historyStorage';
import { mappingStorage } from '../core/storage/mappingStorage';
import { BackupSelection, createLocalBackup, readLocalBackup } from '../core/storage/backupStorage';
import { localArchiveStorage } from '../core/storage/localArchiveStorage';

interface ClearSelection { models: boolean; documents: boolean; mappings: boolean; history: boolean; settings: boolean }
const DEFAULT_BACKUP: BackupSelection = { models: true, documents: false, mappings: true, history: true, settings: true };
function localStorageBytes(): number {
  let bytes = 0;
  try { for (let index = 0; index < localStorage.length; index += 1) { const key = localStorage.key(index) ?? ''; bytes += new Blob([key, localStorage.getItem(key) ?? '']).size; } } catch { return 0; }
  return bytes;
}
function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob); const link = window.document.createElement('a'); link.href = url; link.download = name; link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function Settings() {
  const [settings, setSettings] = useState<DocOsSettings>(() => settingsStorage.get());
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [backupSelection, setBackupSelection] = useState<BackupSelection>(DEFAULT_BACKUP);
  const [clearSelection, setClearSelection] = useState<ClearSelection>({ models: false, documents: false, mappings: false, history: false, settings: false });
  const [templateCount, setTemplateCount] = useState(0);
  const [artifactCount, setArtifactCount] = useState(0);
  const [archiveBytes, setArchiveBytes] = useState(0);
  const [originUsage, setOriginUsage] = useState<{ usage: number | null; quota: number | null; persistent: boolean | null }>({ usage: null, quota: null, persistent: null });
  const importRef = useRef<HTMLInputElement>(null);

  async function refreshStorage() {
    try {
      const [templates, artifacts, estimate] = await Promise.all([localArchiveStorage.listTemplates(), localArchiveStorage.listHistoryArtifacts(), localArchiveStorage.estimate()]);
      setTemplateCount(templates.length); setArtifactCount(artifacts.length);
      setArchiveBytes(templates.reduce((sum, item) => sum + item.size, 0) + artifacts.reduce((sum, item) => sum + item.size, 0));
      setOriginUsage(estimate);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível consultar o armazenamento local.'); }
  }
  useEffect(() => { void refreshStorage(); }, []);
  function update<K extends keyof DocOsSettings>(key: K, value: DocOsSettings[K]) { setSettings((current) => ({ ...current, [key]: value })); setSaved(false); }
  function save() {
    try { settingsStorage.save(settings); setSettings(settingsStorage.get()); setSaved(true); setError(''); setNotice('Preferências salvas neste navegador.'); }
    catch { setError('Não foi possível salvar as preferências locais.'); }
  }
  async function exportBackup() {
    if (backupSelection.documents && !window.confirm('O backup incluirá documentos com dados pessoais armazenados voluntariamente. Guarde o arquivo ZIP em local seguro. Continuar?')) return;
    setBusy(true); setError(''); setNotice('');
    try { const blob = await createLocalBackup(backupSelection); download(blob, `DOC_OS_Backup_${new Date().toISOString().slice(0, 10)}.zip`); setNotice('Backup gerado e baixado.'); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível gerar o backup.'); }
    finally { setBusy(false); }
  }
  async function importBackup(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]; event.target.value = '';
    if (!file) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const restored = await readLocalBackup(file);
      const selections = Object.entries(restored.manifest.selection).filter(([, included]) => included).map(([key]) => key).join(', ') || 'nenhuma categoria';
      const confirmation = window.confirm(`Backup DOC.OS v${restored.manifest.version} validado. Categorias incluídas: ${selections}. Os registros serão mesclados com IDs novos; nada existente será sobrescrito. Preferências incluídas substituirão as atuais. Restaurar?`);
      if (!confirmation) return;

      const importedMappings = mappingStorage.importMany(restored.manifest.mappings.map(({ id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...item }) => item));
      const mappingIdMap = new Map(restored.manifest.mappings.map((item, index) => [item.id, importedMappings[index]!.id]));
      const importedHistory = historyStorage.importMany(restored.manifest.history);
      const historyIdMap = new Map(restored.manifest.history.map((item, index) => [item.id, importedHistory[index]!.id]));
      await localArchiveStorage.saveTemplates(restored.templates.map(({ metadata, original }) => ({ name: metadata.name, originalFileName: metadata.originalFileName, mimeType: metadata.mimeType, original, mappingId: metadata.mappingId ? mappingIdMap.get(metadata.mappingId) : undefined })));
      await localArchiveStorage.saveHistoryArtifacts(restored.artifacts.map(({ metadata, blob }) => {
        const historyId = historyIdMap.get(metadata.historyId);
        if (!historyId) throw new Error(`O documento salvo “${metadata.fileName}” não possui registro de histórico no backup.`);
        return { historyId, kind: metadata.kind, fileName: metadata.fileName, mimeType: metadata.mimeType, blob, auditReportText: metadata.auditReportText };
      }));
      if (restored.manifest.settings) { settingsStorage.save(restored.manifest.settings); setSettings(settingsStorage.get()); }
      await refreshStorage(); setNotice('Backup restaurado por mesclagem. Os registros antigos foram mantidos.');
    } catch (cause) { setError(cause instanceof Error ? `Falha na restauração. Verifique o estado dos registros antes de repetir. ${cause.message}` : 'Falha ao restaurar o backup.'); }
    finally { setBusy(false); }
  }
  async function clearLocalData() {
    const selected = Object.entries(clearSelection).filter(([, enabled]) => enabled).map(([key]) => key);
    if (!selected.length) { setError('Selecione pelo menos uma categoria para limpar.'); return; }
    if (!window.confirm(`Excluir apenas estas categorias do DOC.OS: ${selected.join(', ')}? A ação não pode ser desfeita. Arquivos já baixados no dispositivo não serão removidos.`)) return;
    setBusy(true); setError(''); setNotice('');
    try {
      if (clearSelection.models) await localArchiveStorage.clearTemplates();
      if (clearSelection.documents || clearSelection.history) await localArchiveStorage.clearHistoryArtifacts();
      if (clearSelection.mappings) mappingStorage.clear();
      if (clearSelection.history) historyStorage.clear();
      if (clearSelection.settings) { settingsStorage.clear(); setSettings({ ...DEFAULT_SETTINGS }); }
      await refreshStorage(); setNotice('As categorias selecionadas foram removidas. As demais chaves locais foram preservadas.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível concluir a limpeza selecionada.'); }
    finally { setBusy(false); }
  }
  function toggleBackup(key: keyof BackupSelection) { setBackupSelection((current) => ({ ...current, [key]: !current[key] })); }
  function toggleClear(key: keyof ClearSelection) { setClearSelection((current) => ({ ...current, [key]: !current[key] })); }

  return <><Header title="Configurações" description="Preferências e dados locais do DOC.OS, sem sincronização externa." />
    <section className="settings-panel"><div className="settings-panel-heading"><div><div className="eyebrow cyan">PREFERÊNCIAS</div><h3>Processamento</h3><p>Aplicadas localmente ao iniciar novas interpretações.</p></div></div>
      <label className="settings-field"><span><strong>Limiar de aprovação automática</strong><small>Correspondências abaixo do valor aguardam revisão.</small></span><div><input type="range" min="70" max="95" value={settings.autoApprovalThreshold} onChange={(event) => update('autoApprovalThreshold', Number(event.target.value))} /><output>{settings.autoApprovalThreshold}</output></div></label>
      <label className="settings-field"><span><strong>Padrão de nomenclatura</strong><small>Tokens: {'{template}'}, {'{column}'}, {'{row}'}</small></span><input value={settings.fileNamePattern} onChange={(event) => update('fileNamePattern', event.target.value)} /></label>
      <label className="settings-toggle"><input type="checkbox" checked={settings.includeAuditInBatchZip} onChange={(event) => update('includeAuditInBatchZip', event.target.checked)} /><span><strong>Incluir auditoria nos ZIPs gerados</strong><small>Inclui o relatório consolidado no pacote baixado.</small></span></label>
      <button className="primary-button" onClick={save}>{saved ? <CheckCircle2 size={15} /> : <Save size={15} />}{saved ? 'Preferências salvas' : 'Salvar preferências'}</button>
    </section>

    <section className="settings-panel"><div className="settings-panel-heading"><div><div className="eyebrow cyan">BACKUP LOCAL</div><h3>Exportar ou restaurar dados</h3><p>Arquivo ZIP versionado. O backup não sai do dispositivo além do download/importação que você solicitar.</p></div></div>
      <div className="backup-options">{([['models', 'Modelos completos'], ['documents', 'Documentos e relatórios salvos (podem conter dados pessoais)'], ['mappings', 'Mapeamentos'], ['history', 'Metadados do histórico'], ['settings', 'Preferências']] as Array<[keyof BackupSelection, string]>).map(([key, label]) => <label key={key}><input type="checkbox" checked={backupSelection[key]} onChange={() => toggleBackup(key)} />{label}</label>)}</div>
      <div className="optional-actions"><button className="primary-button" disabled={busy} onClick={() => void exportBackup()}><Download size={15} />Exportar backup</button><input ref={importRef} type="file" accept=".zip,application/zip" hidden onChange={(event) => void importBackup(event)} /><button className="secondary-button" disabled={busy} onClick={() => importRef.current?.click()}><Upload size={15} />Importar backup</button></div>
      <p className="settings-help">A restauração valida o manifesto, mescla registros com novos identificadores e pede confirmação antes de aplicar preferências. Se a gravação local falhar, a tela informa a ocorrência; a operação pode exigir conferência das categorias importadas.</p>
    </section>

    <section className="settings-panel"><div className="settings-panel-heading"><div><div className="eyebrow cyan">ARMAZENAMENTO E PRIVACIDADE</div><h3>Dados neste dispositivo</h3><p>Dados persistentes ficam no origin, navegador e perfil atuais; não são sincronizados.</p></div></div>
      <div className="settings-privacy-grid"><article><LockKeyhole size={18} /><strong>Processamento local</strong><span>Arquivos selecionados são lidos e processados no navegador. Não foi identificado envio da aplicação a APIs externas.</span></article><article><HardDrive size={18} /><strong>{(localStorageBytes() / 1024).toFixed(1)} KB no localStorage</strong><span>{templateCount} modelo(s) e {artifactCount} arquivo(s) salvo(s) · {(archiveBytes / 1024).toFixed(1)} KB conhecidos em IndexedDB.</span></article></div>
      {originUsage.usage !== null && <p className="settings-help">Estimativa do navegador para todo este origin: {(originUsage.usage / 1024 / 1024).toFixed(1)} MB usados de {originUsage.quota ? (originUsage.quota / 1024 / 1024).toFixed(1) : '—'} MB. Persistência concedida pelo navegador: {originUsage.persistent === null ? 'não informada' : originUsage.persistent ? 'sim' : 'não'}.</p>}
      <div className="backup-options clear-options">{([['models', 'Modelos'], ['documents', 'Arquivos salvos'], ['mappings', 'Mapeamentos'], ['history', 'Histórico e arquivos associados'], ['settings', 'Preferências']] as Array<[keyof ClearSelection, string]>).map(([key, label]) => <label key={key}><input type="checkbox" checked={clearSelection[key]} onChange={() => toggleClear(key)} />{label}</label>)}</div>
      <button className="danger-button" disabled={busy || !Object.values(clearSelection).some(Boolean)} onClick={() => void clearLocalData()}><Trash2 size={15} />Excluir dados selecionados</button>
    </section>
    {notice && <div className="success-box" role="status"><CheckCircle2 size={16} />{notice}</div>}{error && <div className="error-box" role="alert"><AlertCircle size={16} />{error}</div>}
  </>;
}
