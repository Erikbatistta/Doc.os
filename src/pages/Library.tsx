import { useEffect, useState } from 'react';
import { Copy, FileText, Trash2 } from 'lucide-react';
import { Header } from '../components/layout/Header';
import { mappingStorage } from '../core/storage/mappingStorage';
import { SavedMapping } from '../core/types';

export function Library() {
  const [items, setItems] = useState<SavedMapping[]>([]);
  const [error, setError] = useState('');
  function refresh() { setItems(mappingStorage.list()); }
  useEffect(refresh, []);
  function duplicate(item: SavedMapping) {
    const name = window.prompt('Nome da cópia:', `${item.name} (cópia)`);
    if (!name?.trim()) return;
    try { mappingStorage.duplicate(item.id, name); setError(''); refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível duplicar o mapeamento.'); }
  }
  function remove(item: SavedMapping) {
    if (!window.confirm(`Excluir o mapeamento “${item.name}”?`)) return;
    try { mappingStorage.delete(item.id); setError(''); refresh(); }
    catch { setError('Não foi possível excluir o mapeamento. Verifique o armazenamento local do navegador.'); }
  }
  return <><Header title="Biblioteca de Modelos" description="Gerencie configurações de mapeamento armazenadas neste navegador." />
    {error && <div className="error-box">{error}</div>}
    {!items.length ? <div className="library-empty"><div className="quick-icon"><FileText size={20} /></div><h3>Nenhum mapeamento salvo</h3><p>Salve um mapeamento durante um processamento para encontrá-lo aqui.</p></div> : <div className="library-list">{items.map((item) => <article className="library-card" key={item.id}><div className="library-card-icon"><FileText size={18} /></div><div className="library-card-copy"><strong>{item.name}</strong><span>{item.associations.length} campos · atualizado em {new Date(item.updatedAt).toLocaleString('pt-BR')}</span><small>{item.expectedHeaders.length} colunas esperadas</small></div><button className="icon-button" title="Duplicar" onClick={() => duplicate(item)}><Copy size={16} /></button><button className="icon-button danger" title="Excluir" onClick={() => remove(item)}><Trash2 size={16} /></button></article>)}</div>}
  </>;
}
