export type ChatPreference='pinned'|'archived'|'muted';
export type ChatPrefs=Record<string,Partial<Record<ChatPreference,boolean>>>;
export const prefKey=(account:string)=>'locat:chats:v1:'+account;
export function chatPrefs(account:string):ChatPrefs{
 try{const value=JSON.parse(localStorage.getItem(prefKey(account))||'{}');return value&&typeof value==='object'?value:{};}catch{return {};}
}
