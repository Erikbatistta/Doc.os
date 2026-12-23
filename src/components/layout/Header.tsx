interface HeaderProps { title: string; description: string }
export function Header({ title, description }: HeaderProps) {
  return <header className="page-header"><div><div className="eyebrow">DOC.OS / WORKSPACE</div><h1>{title}</h1><p>{description}</p></div><div className="local-badge"><span className="privacy-dot" /> LOCAL-FIRST</div></header>;
}
