import { useEffect, useRef, useState } from 'react';
import { AlertCircle, LoaderCircle } from 'lucide-react';

export function DocumentPreview({ blob, onReady }: { blob: Blob; onReady: (ready: boolean) => void }) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const styleRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  useEffect(() => {
    let cancelled = false;
    const body = bodyRef.current;
    const styles = styleRef.current;
    if (!body || !styles) return;
    body.replaceChildren(); styles.replaceChildren(); setState('loading'); onReady(false);
    void import('docx-preview').then(({ renderAsync }) => renderAsync(blob, body, styles, { breakPages: true, renderHeaders: true, renderFooters: true, useBase64URL: true }))
      .then(() => { if (cancelled) { body.replaceChildren(); styles.replaceChildren(); } else { setState('ready'); onReady(true); } })
      .catch(() => { if (!cancelled) { setState('error'); onReady(false); } });
    return () => { cancelled = true; body.replaceChildren(); styles.replaceChildren(); };
  }, [blob, onReady]);
  return <section className="preview-panel"><div className="preview-title"><div><div className="eyebrow cyan">CONFERÊNCIA VISUAL</div><h3>Pré-visualização do documento</h3><p>Confira conteúdo, tabelas e paginação antes de exportar.</p></div>{state === 'loading' && <LoaderCircle className="spin" size={18} />}</div>{state === 'error' && <div className="error-box"><AlertCircle size={16} />Não foi possível renderizar a pré-visualização deste DOCX. O arquivo continua disponível para download após confirmação da auditoria.</div>}<div className="docx-preview-scroll"><div ref={styleRef} /><div ref={bodyRef} className="docx-preview-body" /></div></section>;
}
