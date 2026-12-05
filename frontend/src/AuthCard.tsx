import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Starfield } from './components/Universe'
import { ThemeToggle } from './ThemeProvider'

export function AuthCard({title,children}:{title:string;children:ReactNode}) {
  return <><Starfield/><main className="auth-page"><div className="auth-theme"><ThemeToggle/></div>
    <section className="auth-card"><Link className="auth-brand" to="/retrieval">人生实验室</Link>
      <h1>{title}</h1>{children}
    </section>
  </main></>
}
