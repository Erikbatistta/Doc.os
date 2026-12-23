import { Children, isValidElement, useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type ComponentPropsWithoutRef, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import './app-select.css';

type NativeSelectProps = ComponentPropsWithoutRef<'select'>;
type Option = { value: string; label: string; disabled: boolean };
type AppSelectProps = NativeSelectProps & { searchThreshold?: number };

export function normalizeSelectSearch(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR').trim();
}

function optionText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(optionText).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return optionText(node.props.children);
  return '';
}

function readOptions(children: ReactNode): Option[] {
  const result: Option[] = [];
  Children.forEach(children, (child) => {
    if (!isValidElement<{ value?: string | number; disabled?: boolean; children?: ReactNode }>(child)) return;
    if (child.type === 'optgroup') {
      Children.forEach(child.props.children, (nested) => {
        if (!isValidElement<{ value?: string | number; disabled?: boolean; children?: ReactNode }>(nested) || nested.type !== 'option') return;
        result.push({ value: String(nested.props.value ?? optionText(nested.props.children)), label: optionText(nested.props.children), disabled: Boolean(child.props.disabled || nested.props.disabled) });
      });
    } else if (child.type === 'option') {
      result.push({ value: String(child.props.value ?? optionText(child.props.children)), label: optionText(child.props.children), disabled: Boolean(child.props.disabled) });
    }
  });
  return result;
}

export function AppSelect({ children, value, defaultValue, onChange, disabled, className = '', id, 'aria-label': ariaLabel, searchThreshold = 10, ...props }: AppSelectProps) {
  const uid = useId();
  const listId = `${uid}-list`;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const nativeRef = useRef<HTMLSelectElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [placement, setPlacement] = useState<CSSProperties>({});
  const options = useMemo(() => readOptions(children), [children]);
  const selectedValue = value === undefined ? String(defaultValue ?? '') : String(value);
  const selectedIndex = options.findIndex((option) => option.value === selectedValue);
  const selected = options[selectedIndex];
  const searchable = options.length >= searchThreshold;
  const visible = useMemo(() => {
    const normalized = normalizeSelectSearch(query);
    return options.map((option, index) => ({ ...option, index })).filter((option) => !normalized || normalizeSelectSearch(option.label).includes(normalized));
  }, [options, query]);

  const position = () => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const margin = 8;
    const width = Math.min(Math.max(rect.width, 250), window.innerWidth - margin * 2);
    const left = Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin));
    const below = window.innerHeight - rect.bottom;
    const above = rect.top;
    const up = below < 300 && above > below;
    setPlacement({ left, width, ...(up ? { bottom: window.innerHeight - rect.top + 5, maxHeight: Math.max(130, above - 14) } : { top: rect.bottom + 5, maxHeight: Math.max(130, below - 14) }) });
  };
  const show = () => {
    if (disabled) return;
    setQuery('');
    setActiveIndex(Math.max(0, selectedIndex));
    position();
    setOpen(true);
  };
  const close = (restoreFocus = false) => {
    setOpen(false);
    setQuery('');
    if (restoreFocus) requestAnimationFrame(() => triggerRef.current?.focus());
  };
  const choose = (option: Option) => {
    if (option.disabled || !nativeRef.current) return;
    const native = nativeRef.current;
    native.value = option.value;
    native.dispatchEvent(new Event('change', { bubbles: true }));
    close(true);
  };

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!triggerRef.current?.contains(target) && !listRef.current?.contains(target)) close();
    };
    const onReposition = () => position();
    document.addEventListener('pointerdown', onPointer);
    window.addEventListener('resize', onReposition);
    window.addEventListener('scroll', onReposition, true);
    if (searchable) requestAnimationFrame(() => listRef.current?.querySelector<HTMLInputElement>('.app-select-search')?.focus());
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('resize', onReposition);
      window.removeEventListener('scroll', onReposition, true);
    };
  }, [open, searchable]);

  const moveActive = (direction: number) => {
    if (!visible.length) return;
    let next = Math.max(0, visible.findIndex((option) => option.index === activeIndex));
    for (let count = 0; count < visible.length; count += 1) {
      next = (next + direction + visible.length) % visible.length;
      if (!visible[next].disabled) { setActiveIndex(visible[next].index); return; }
    }
  };
  const onTriggerKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (!open) show();
      else if (event.key === 'Enter' || event.key === ' ') { const option = options[activeIndex]; if (option) choose(option); }
      else moveActive(event.key === 'ArrowUp' ? -1 : 1);
    } else if (event.key === 'Escape' && open) { event.preventDefault(); close(true); }
  };
  const onListKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') { event.preventDefault(); close(true); }
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); moveActive(event.key === 'ArrowUp' ? -1 : 1); }
    else if (event.key === 'Home' || event.key === 'End') { event.preventDefault(); const option = event.key === 'Home' ? visible.find((item) => !item.disabled) : [...visible].reverse().find((item) => !item.disabled); if (option) setActiveIndex(option.index); }
    else if (event.key === 'Enter') { event.preventDefault(); const option = options[activeIndex]; if (option) choose(option); }
    else if (event.key === 'Tab') close();
  };
  const nativeChange = (event: ChangeEvent<HTMLSelectElement>) => onChange?.(event);

  return <span className="app-select">
    <button ref={triggerRef} id={id} type="button" className={`app-select-trigger ${className}`} role="combobox" aria-label={ariaLabel} aria-haspopup="listbox" aria-expanded={open} aria-controls={listId} aria-activedescendant={open ? `${listId}-${activeIndex}` : undefined} disabled={disabled} onClick={() => open ? close() : show()} onKeyDown={onTriggerKey}>
      <span className="app-select-value">{selected?.label || 'Selecione'}</span><ChevronDown size={17} aria-hidden="true" className={open ? 'is-open' : ''} />
    </button>
    <select ref={nativeRef} className="app-select-native" hidden aria-hidden="true" tabIndex={-1} value={value} defaultValue={defaultValue} disabled={disabled} onChange={nativeChange} {...props}>{children}</select>
    {open && createPortal(<div ref={listRef} id={listId} role="listbox" aria-label={ariaLabel || 'Opções'} className="app-select-popover" style={placement} onKeyDown={onListKey}>
      {searchable && <div className="app-select-search-wrap"><input className="app-select-search" type="search" value={query} placeholder="Pesquisar opções…" aria-label="Pesquisar opções" onChange={(event) => { const nextQuery = event.target.value; const normalized = normalizeSelectSearch(nextQuery); setQuery(nextQuery); setActiveIndex(options.find((option) => !option.disabled && (!normalized || normalizeSelectSearch(option.label).includes(normalized))) ? options.findIndex((option) => !option.disabled && (!normalized || normalizeSelectSearch(option.label).includes(normalized))) : -1); }} onKeyDown={(event) => { if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === 'Escape' || event.key === 'Home' || event.key === 'End' || event.key === 'Tab') onListKey(event); }} /></div>}
      <div className="app-select-options">{visible.map((option) => <button type="button" id={`${listId}-${option.index}`} role="option" aria-selected={option.index === selectedIndex} aria-disabled={option.disabled || undefined} className={`app-select-option${option.index === activeIndex ? ' is-active' : ''}`} key={`${option.value}-${option.index}`} onMouseEnter={() => setActiveIndex(option.index)} onClick={() => choose(option)}>
        <span>{option.label}</span>{option.index === selectedIndex && <Check size={16} aria-hidden="true" />}
      </button>)}{visible.length === 0 && <div className="app-select-empty">Nenhuma opção encontrada.</div>}</div>
    </div>, document.body)}
  </span>;
}
