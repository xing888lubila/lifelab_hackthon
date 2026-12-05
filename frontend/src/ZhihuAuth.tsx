import { useRef, useState, type ReactNode } from 'react'
import { Link2, LoaderCircle, UserRound } from 'lucide-react'
import { request } from './api'
import { AuthCard } from './AuthCard'
import type { User } from './AuthProvider'

export interface ZhihuStatus {
  enabled: boolean
  linked: boolean
  pending: boolean
}

export const zhihuApi = {
  status: () => request<ZhihuStatus>('/auth/zhihu/status'),
  startBinding: () => request<{url:string}>('/auth/zhihu/bind/start',{method:'POST'}),
  complete: (choice:{action:'create'} | {action:'link';expected_user_id:string}) =>
    request<User>('/auth/zhihu/complete',{method:'POST',body:JSON.stringify(choice)}),
  cancel: () => request('/auth/zhihu/cancel',{method:'POST'}),
}

export function ZhihuChoice({user,signedIn,leave,renderPasswordLogin}:{
  user:User|null
  signedIn:(user:User)=>void
  leave:()=>void
  renderPasswordLogin:(back:()=>void)=>ReactNode
}) {
  const [passwordLogin,setPasswordLogin]=useState(false)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  async function finish(action:'complete'|'cancel') {
    if(busy)return
    setBusy(true)
    setError('')
    try {
      if(action==='cancel') {
        await zhihuApi.cancel()
      } else {
        const next=await zhihuApi.complete(user ? {action:'link',expected_user_id:user.id} : {action:'create'})
        signedIn(next)
      }
      leave()
    } catch(cause) {
      setError((cause as Error).message)
    } finally {
      setBusy(false)
    }
  }
  if(passwordLogin && !user) return renderPasswordLogin(()=>setPasswordLogin(false))
  return <AuthCard title={user?'确认绑定知乎账号':'选择登录账户'}>
    <p>{user ? <>将刚授权的知乎账号绑定到站内账号 <strong>{user.username}</strong>。以后用任一方式登录，都能看到这个账号原有的聊天和探索记录。</>
      : '已有站内账号？用原用户名和密码登录并确认绑定，之后就可以通过知乎打开原来的记录。'}</p>
    {error && <p className="auth-error" role="alert">{error}</p>}
    <div className="auth-zhihu-actions">
      {user ? <button className="auth-primary" disabled={busy} onClick={()=>void finish('complete')}>确认绑定到此账号</button>
        : <>
          <button className="auth-primary" disabled={busy} onClick={()=>setPasswordLogin(true)}>登录已有账号</button>
          <button disabled={busy} onClick={()=>void finish('complete')}>创建新的普通账号并登录</button>
        </>}
      <button className="auth-switch" disabled={busy} onClick={()=>void finish('cancel')}>{user?'取消并返回':'返回登录'}</button>
    </div>
  </AuthCard>
}

export function AccountIdentity({user,linked}:{user:User;linked:boolean}) {
  const menu=useRef<HTMLDetailsElement>(null)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  async function bind() {
    if(busy || linked)return
    setBusy(true)
    setError('')
    try {
      const {url}=await zhihuApi.startBinding()
      window.location.assign(url)
    } catch(cause) {
      setError((cause as Error).message)
      setBusy(false)
    }
  }
  return <details className="account-identity" ref={menu}
    onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget) && menu.current)menu.current.open=false}}
    onKeyDown={event=>{
      if(event.key==='Escape' && menu.current?.open) {
        menu.current.open=false
        menu.current.querySelector('summary')?.focus()
      }
    }}>
    <summary aria-label={'账号设置，'+user.username} title="账号设置"><UserRound size={15}/><span className="account-name">{user.username}</span></summary>
    <div className="account-identity-menu">
      <strong>{user.username}</strong>
      {linked?<span>已绑定知乎账号</span>
        :<button type="button" disabled={busy} onClick={()=>void bind()}>{busy?<LoaderCircle className="spin" size={15}/>:<Link2 size={15}/>}绑定知乎账号</button>}
      {error && <p role="alert">{error}</p>}
    </div>
  </details>
}
