import { BookCheck, ShieldCheck } from 'lucide-react'

interface HeaderProps {
  activeView: 'checker' | 'admin'
  onSelectView: (view: 'checker' | 'admin') => void
  adminUsername: string | null
}

export function Header({ activeView, onSelectView, adminUsername }: HeaderProps) {
  return (
    <header className="site-header">
      <div className="site-header-inner">
        <div className="brand">
          <div className="brand-crest" aria-hidden="true">
            <BookCheck size={22} />
          </div>
          <div>
            <div className="brand-title">HLP Proposal Checker</div>
            <div className="brand-sub">
              Huffaz Leadership Program · Credited Co-Curricular Centre (CCC), IIUM
            </div>
          </div>
        </div>

        <nav className="header-nav" aria-label="Primary Navigation">
          <button
            id="nav-checker-tab"
            type="button"
            className={`nav-tab ${activeView === 'checker' ? 'active' : ''}`}
            onClick={() => onSelectView('checker')}
          >
            <BookCheck size={16} />
            Proposal Checker
          </button>
          <button
            id="nav-admin-tab"
            type="button"
            className={`nav-tab ${activeView === 'admin' ? 'active' : ''}`}
            onClick={() => onSelectView('admin')}
          >
            <ShieldCheck size={16} />
            HLP Admin
            {adminUsername ? ` (${adminUsername})` : ''}
          </button>
        </nav>
      </div>
    </header>
  )
}
