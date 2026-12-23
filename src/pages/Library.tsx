import { ChangeEvent, useEffect, useRef, useState } from 'react';
import { Copy, Download, FilePlus2, FileText, Pencil, Trash2, Upload } from 'lucide-react';
import { Header } from '../components/layout/Header';
import { mappingStorage } from '../core/storage/mappingStorage';
import { localArchiveStorage, StoredTemplate } from '../core/storage/localArchiveStorage';
import { readTemplateFile } from '../core/readers/textTemplateReader';
import { SavedMapping } from '../core/types';

interface LibraryProps { onUseTemplate: (file: File, mappingId: string | undefined, mode: 'process' | 'batch') => void }

function download(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = window.document.createElement('a');
  link.href = url; link.download = fileName; link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function Library({ onUseTemplate }: LibraryProps) {
  const [items, setItems] = useState<StoredTemplate[]>([]);
  const [legacy, setLegacy] = useState<SavedMapping[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);

  async function refresh() {
    try { setItems(await localArchiveStorage.listTemplates()); setLegacy(mappingStorage.list()); setError(''); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível abrir a biblioteca local.'); }
  }
  useEffect(() => { void refresh(); }, []);

  async function importTemplate(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const name = window.prompt('Nome do modelo:', file.name.replace(/\.[^.]+$/, ''));
    if (!name?.trim()) return;
    setBusy(true);
    try { await readTemplateFile(file); await localArchiveStorage.saveTemplate({ name: name.trim(), originalFileName: file.name, mimeType: file.type, original: file }); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Falha ao salvar o modelo neste dispositivo.'); }
    finally { setBusy(false); }
  }
  async function useTemplate(item: StoredTemplate, mode: 'process' | 'batch') {
    setBusy(true);
    try {
      const current = await localArchiveStorage.getTemplate(item.id);
      if (!current) throw new Error('O modelo não foi encontrado no armazenamento local.');
      onUseTemplate(new File([current.original], current.originalFileName, { type: current.mimeType }), current.mappingId, mode);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível carregar o modelo.'); }
    finally { setBusy(false); }
  }
  async function rename(item: StoredTemplate) {
    const name = window.prompt('Novo nome do modelo:', item.name);
    if (!name?.trim() || name.trim() === item.name) return;
    try { await localArchiveStorage.renameTemplate(item.id, name); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível renomear o modelo.'); }
  }
  async function duplicate(item: StoredTemplate) {
    const name = window.prompt('Nome da cópia:', `${item.name} (cópia)`);
    if (!name?.trim()) return;
    try { await localArchiveStorage.duplicateTemplate(item.id, name); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível duplicar o modelo.'); }
  }
  async function remove(item: StoredTemplate) {
    if (!window.confirm(`Excluir o modelo “${item.name}” armazenado neste navegador?`)) return;
    try { await localArchiveStorage.deleteTemplate(item.id); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível excluir o modelo.'); }
  }

  return <><Header title="Biblioteca de Modelos" description="Modelos completos são guardados somente neste dispositivo e usados sem importar o contrato novamente." />
    <div className="library-toolbar"><div><strong>{items.length} modelo(s) completo(s)</strong><span>Arquivos originais armazenados voluntariamente no navegador.</span></div><input ref={importRef} hidden type="file" accept=".docx,.txt,.rtf,.doc" onChange={(event) => void importTemplate(event)} /><button className="primary-button" disabled={busy} onClick={() => importRef.current?.click()}><FilePlus2 size={16} />Importar modelo</button></div>
    {error && <div className="error-box" role="alert">{error}</div>}
    {items.length ? <div className="library-list">{items.map((item) => <article className="library-card" key={item.id}><div className="library-card-icon"><FileText size={18} /></div><div className="library-card-copy"><strong>{item.name}</strong><span>{item.originalFileName} · {(item.size / 1024).toFixed(1)} KB</span><small>{item.mappingId ? 'Mapeamento associado; será revalidado com a nova origem.' : 'Modelo completo sem mapeamento associado.'}</small></div><button className="secondary-button" disabled={busy} onClick={() => void useTemplate(item, 'process')}><Upload size={14} />Novo documento</button><button className="secondary-button" disabled={busy} onClick={() => void useTemplate(item, 'batch')}><Upload size={14} />Usar no lote</button><button className="icon-button" title="Baixar original" onClick={() => download(item.original, item.originalFileName)}><Download size={16} /></button><button className="icon-button" title="Renomear" onClick={() => void rename(item)}><Pencil size={16} /></button><button className="icon-button" title="Duplicar" onClick={() => void duplicate(item)}><Copy size={16} /></button><button className="icon-button danger" title="Excluir" onClick={() => void remove(item)}><Trash2 size={16} /></button></article>)}</div> : <div className="library-empty"><div className="quick-icon"><FilePlus2 size={20} /></div><h3>Nenhum modelo completo salvo</h3><p>Importe um documento aqui ou use “Salvar como modelo” após gerar um documento.</p></div>}
    {legacy.length > 0 && <section className="legacy-mapping-list"><h3>Mapeamentos antigos</h3><p>Estes registros guardam somente associações. Para reutilizá-los, importe o documento original no processamento.</p>{legacy.map((item) => <article key={item.id}><FileText size={16} /><div><strong>{item.name}</strong><span>{item.associations.length} vínculo(s) · atualizado em {new Date(item.updatedAt).toLocaleString('pt-BR')}</span></div><button className="icon-button" title="Duplicar mapeamento" onClick={() => { const name = window.prompt('Nome da cópia:', `${item.name} (cópia)`); if (name?.trim()) { try { mappingStorage.duplicate(item.id, name); void refresh(); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Falha ao duplicar mapeamento.'); } } }}><Copy size={16} /></button><button className="icon-button danger" title="Excluir mapeamento" onClick={() => { if (window.confirm(`Excluir o mapeamento “${item.name}”?`)) { mappingStorage.delete(item.id); void refresh(); } }}><Trash2 size={16} /></button></article>)}</section>}
  </>;
}
