import type { OperationResult } from "../contracts/common";

export type AuthenticatedAccount = { id: string; username: string; displayName: string; lcCode?: string; bio?: string; avatarUrl?: string; mfaEnabled?: boolean; isAdmin?: boolean; role?: "user" | "admin"; status?: "active" | "pending" | "disabled"; mustChangePassword?: boolean; globalIdentity?: {serverId:string;authority:string;address:string;accountUri:string}|null };

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    credentials: "same-origin",
    cache: "no-store",
    signal: init?.signal ?? AbortSignal.timeout(10000),
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const data: unknown = await response.json();
  if (!response.ok) {
    const error = data as { error?: string; code?: string };
    throw Object.assign(new Error(error.error ?? "Request failed"), { code: error.code });
  }
  return data as T;
}

function result(error: unknown): { status: "error"; code: string; message: string } {
  const code = error && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : "AUTH_REQUEST_FAILED";
  return { status: "error", code, message: error instanceof Error ? error.message : "Authentication failed" };
}

/** API client for a same-origin Locat 3.0 development server. No fixture login. */
export const liveAuthApi = {
  async register(input: { username: string; displayName: string; password: string; inviteCode?: string }): Promise<OperationResult<{ pendingApproval?: boolean }>> {
    try {
      const data = await request<{ pendingApproval?: boolean }>("/api/auth/register", { method: "POST", body: JSON.stringify(input) });
      return { status: "ok", value: { pendingApproval: data.pendingApproval === true } };
    } catch (error) { return result(error); }
  },
  async signIn(input: { username: string; password: string; adminOnly?: boolean; totpCode?: string }): Promise<OperationResult> {
    try {
      await request("/api/auth/login", { method: "POST", body: JSON.stringify(input) });
      return { status: "ok", value: undefined };
    } catch (error) { return result(error); }
  },
  async inspectSession():Promise<{status:'ready';user:AuthenticatedAccount}|{status:'signedOut'}|{status:'unavailable'}>{
    try{
      const response=await fetch('/api/auth/me',{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(10000)});
      if(response.status===401)return {status:'signedOut'};
      if(!response.ok)return {status:'unavailable'};
      const data=await response.json();
      if(!data?.user||typeof data.user.id!=='string'||typeof data.user.username!=='string'||typeof data.user.displayName!=='string')return {status:'unavailable'};
      return {status:'ready',user:data.user};
    }catch{return {status:'unavailable'};}
  },
  async currentAccount(): Promise<AuthenticatedAccount | null> {
    try {
      const data = await request<{ user: AuthenticatedAccount }>("/api/auth/me");
      return data.user;
    } catch { return null; }
  },
  async signOut(): Promise<OperationResult> {
    try {
      await request("/api/auth/logout", { method: "POST" });
      return { status: "ok", value: undefined };
    } catch (error) { return result(error); }
  },
};
