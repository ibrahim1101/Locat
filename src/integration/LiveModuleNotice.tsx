import {LiveAccountSettings} from './LiveAccountSettings';
import {useSession} from '../app/session';
import {Screen} from '../layouts/Screen';
import {Button,StateView} from '../ui';
/** Live settings use real controls; other modules retain explicit unavailable states. */
export function LiveModuleNotice({title,section='all'}:{title:string;section?:'profile'|'settings'|'all'}){
 const {adapter,connection,user}=useSession();
 if(title==='Profile'||title==='Settings')return <Screen title={title} subtitle={user?`${user.displayName} · ${user.lcCode}`:'Local device'} actions={<Button size="sm" variant="ghost" onClick={()=>void adapter.auth.signOut()}>{user?'Sign out':'Leave local mode'}</Button>}><div className="mx-auto max-w-3xl space-y-5">{user?<LiveAccountSettings section={section}/>:<StateView kind="offline" title="Sign in required" body="Sign in to manage your profile and Locat settings."/>}</div></Screen>;
 return <Screen title={title} subtitle="Live integration pending" actions={<Button variant="ghost" onClick={()=>void adapter.auth.signOut()}>{user?'Sign out':'Leave local mode'}</Button>}><div className="mx-auto max-w-3xl space-y-5" data-testid="live-module-notice"><StateView kind="empty" title="This module is not connected yet" body="Its live backend integration is still being implemented. No preview records are shown as your data."/><p className="text-sm text-ink-3">Server: {connection.server}.</p></div></Screen>;
}
