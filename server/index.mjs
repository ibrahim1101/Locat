import {createPhoneAlerts} from './phoneAlerts.mjs';
import {createRemoteStatusHandler} from './remoteInfrastructure.mjs';
import { generateTotpSecret, totpOtpAuthUri, verifyTotpCode } from './totp.mjs';
import { createChallengeStore, toBase64Url, verifyPasskeyAssertion, verifyPasskeyRegistration } from './webauthn.mjs';
import { createCallStore } from './calls.mjs';
import {togetherSessions} from './together.mjs';
import { startLocalMatrixHomeserver } from './matrixLocalHomeserver.mjs';
const passkeyChallenges = createChallengeStore();
import {parseAuditQuery} from './auditEvents.mjs';
import {createSessionSecurityHandler} from './sessionSecurity.mjs';
import {createMatrixRevocationWorker} from './matrixRevocation.mjs';
import {loadMatrixAppserviceFile} from './matrixAppserviceFile.mjs';
import {createManagedMatrixProvisioner} from './matrixProvisioning.mjs';
import { createMatrixGateway } from './matrixGateway.mjs';
import { verifyLinkProof } from './linkProof.mjs';
import { matrixProvider, createMatrixBindingHandler } from './matrixBinding.mjs';
import { iceConfiguration } from './ice.mjs';
import { accountIdentity, localDiscoveryQuery } from './globalIdentity.mjs';
import { attachRealtime } from './realtime.mjs';
/**
 * Locat 3.0 development authentication service.
 * Run with Node 24+: node server/index.mjs
 * Uses built-in modules and versioned SQLite persistence (Node 24+).
 * Never expose this development service directly to the public internet.
 */
import { createServer as createHttpServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { networkInterfaces } from "node:os";
import { isPrivateLanHost } from "./config.mjs";
import { readLanTlsPair } from "./lanTls.mjs";
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { serverConfig, requestOrigin } from "./config.mjs";
import { serveStatic } from "./static.mjs";
import { randomBytes, scrypt as scryptCallback, timingSafeEqual, createHash } from "node:crypto";
import { promisify } from "node:util";
import { createMediaLibrary } from "./media.mjs";
import { createMediaWatcher } from "./mediaWatcher.mjs";
import { detectHardwareEncoders } from "./mediaMetadata.mjs";
import { createPlexConnector } from "./plexConnector.mjs";
import { createLanDiscovery } from "./lanDiscovery.mjs";
import { createWakeOnLan } from "./wakeOnLan.mjs";
import { createCinemaHlsManager } from "./cinemaHls.mjs";
import {createMediaAccess} from "./mediaAccess.mjs";
import { createRateLimiter } from "./rateLimit.mjs";
import { createLinkHandler } from "./link.mjs";
import { createPrivateHandler } from "./privateStore.mjs";
import { createAdminHandler, hashInviteCode } from "./admin.mjs";
import { createEcosystemHandler } from "./ecosystemApi.mjs";
import { createFilesHandler } from "./filesApi.mjs";
import { createMediaClip } from "./mediaClip.mjs";
import { openDatabase } from "./database.mjs";

const scrypt = promisify(scryptCallback);
if (process.env.LOCAT_DATA_FILE) throw new Error("LOCAT_DATA_FILE is retired; set LOCAT_DATABASE_FILE to a new SQLite path. Legacy JSON is never overwritten.");
const config = serverConfig();
const connectivity = iceConfiguration();
let matrix = matrixProvider();
const db = openDatabase(process.env.LOCAT_DATABASE_FILE ?? "./server/data/locat.sqlite");
const callStore = createCallStore(db);
const matrixServiceFile=process.env.LOCAT_MATRIX_APPSERVICE_FILE;
if(matrixServiceFile&&!matrix)throw new Error('Managed Matrix accounts require a configured sidecar');
let localMatrix = null;
let matrixProvisioner = matrixServiceFile ? createManagedMatrixProvisioner({provider:matrix,...await loadMatrixAppserviceFile(matrixServiceFile,db.serverId,matrix.serverName),serverId:db.serverId,store:db.matrixBindings,managedDevices:db.matrixManagedDevices}) : null;
if (!matrix && !matrixServiceFile && process.env.LOCAT_DISABLE_LOCAL_MATRIX !== '1') {
  const localServiceToken = randomBytes(48).toString('base64url');
  const localDb = join(dirname(resolve(process.env.LOCAT_DATABASE_FILE ?? "./server/data/locat.sqlite")), "matrix-local.sqlite");
  localMatrix = await startLocalMatrixHomeserver({ dbFile: localDb, serverName: "locat.local", serviceToken: localServiceToken });
  matrix = matrixProvider({ LOCAT_MATRIX_UPSTREAM: localMatrix.origin, LOCAT_MATRIX_SERVER_NAME: "locat.local" });
  matrixProvisioner = createManagedMatrixProvisioner({ provider: matrix, serviceToken: localServiceToken, serverId: db.serverId, store:db.matrixBindings, managedDevices: db.matrixManagedDevices });
}
const matrixCleanup=matrixProvisioner?createMatrixRevocationWorker({store:db.matrixRevocations,revoke:(job,recheck)=>matrixProvisioner.revokeQueuedDevice(job,recheck)}):null;
const { host, port } = config;
const mediaShareLimit=createRateLimiter(30,60000);
const userSearchLimit=createRateLimiter(30,60000);
const contactLimit=createRateLimiter(60,60000);
const mediaAccess=createMediaAccess(db);
const mediaLibrary = createMediaLibrary(mediaAccess.roots,{authorize:mediaAccess.authorize,scanEnabled:mediaAccess.scanEnabled});
const watchEnabled = () => createMediaWatcher(mediaAccess.roots.filter(mediaAccess.scanEnabled), () => { void mediaLibrary.refresh({ force: true }).catch(() => {}); });
let watcher = watchEnabled();
const mediaWatcher = {
  get active(){ return watcher.active; },
  restart(){ watcher.stop(); watcher = watchEnabled(); },
  stop(){ watcher.stop(); }
};
const cinemaHls = createCinemaHlsManager();
const plexConnector = createPlexConnector();
const wakeOnLan = createWakeOnLan();
const lanDiscovery = createLanDiscovery({
  enabled: process.env.LOCAT_LAN_DISCOVERY === "1" || config.lanMode,
  serverId: db.serverId,
  name: db.getServerSettings().serverName,
  port,
  tls: config.secure,
});
const hlsStartLimit = createRateLimiter(12, 60000);
const wolLimit = createRateLimiter(10, 60000);
const plexLimit = createRateLimiter(20, 60000);
const authLimit = createRateLimiter();
const mediaRefreshAccountLimit = createRateLimiter(6);
const mediaRefreshGlobalLimit = createRateLimiter(30);
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
let queue = Promise.resolve();

function serialized(fn) {
  const next = queue.then(fn);
  queue = next.catch(() => {});
  return next;
}
function json(res, status, body, headers = {}) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "same-origin", "Cross-Origin-Resource-Policy": "same-origin", ...headers });
  res.end(JSON.stringify(body));
}
async function body(req, maximum = 16384) {
  const chunks=[]; let size=0;
  for await (const chunk of req) {
    size += chunk.length;
    if(size > maximum) throw Object.assign(new Error("Request too large"), {status:413});
    chunks.push(chunk);
  }
  try { return JSON.parse(new TextDecoder("utf-8", {fatal:true}).decode(Buffer.concat(chunks))); }
  catch { throw Object.assign(new Error("Invalid JSON or UTF-8"), {status:400}); }
}
async function authenticatedBody(req,user,maximum){
  const input=await body(req,maximum);
  if(req.aborted||sessionUser(req)?.id!==user.id)throw Object.assign(new Error('Session changed during account operation'),{status:401});
  return input;
}
function visibleTo(user,viewerId,policy) { return user.id===viewerId || (!db.blocked(user.id,viewerId) && (policy==='everyone' || policy==='contacts' && db.acceptedContact(user.id,viewerId))); }
function publicUser(user,viewerId=user.id) { return { id:user.id,username:visibleTo(user,viewerId,user.usernameVisibility)?user.username:'',displayName:user.displayName,lcCode:'LC-'+user.lcCode,globalIdentity:accountIdentity(user,config.origin,db.serverId),bio:visibleTo(user,viewerId,user.profileVisibility)?user.bio:'',avatarUrl:visibleTo(user,viewerId,user.profileVisibility)&&user.avatarDataUrl?user.avatarDataUrl:undefined, ...(viewerId===user.id?{isAdmin:user.role==='admin',role:user.role??'user',status:user.status??'active',mustChangePassword:Boolean(user.mustChangePassword),mfaEnabled:Boolean(db.mfaSecret(user.id)?.enabled)}:{}) }; }
function cookie(req) {
  const match = /(?:^|;\s*)locat_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie ?? "");
  return match?.[1] ?? null;
}
// Only report a count to the private Android parent process.
const phoneSessions=new Map();
function sessionUser(req) {
  const token = cookie(req);
  if (!token) return null;
  const digest = createHash("sha256").update(token).digest("hex");
  const user=db.sessionUser(digest,Date.now())??null;
  if(user&&req.headers['x-locat-account']!==undefined&&req.headers['x-locat-account']!==user.id)throw Object.assign(new Error('Signed-in account changed; reopen this tool'),{status:403});
  if(user&&process.env.LOCAT_EMBEDDED_PHONE==='1'&&phoneSessions.size<1000)phoneSessions.set(digest,{time:Date.now(),os:/Android/i.test(req.headers['user-agent'])?'Android':/Windows/i.test(req.headers['user-agent'])?'Windows':/iPhone|iPad/i.test(req.headers['user-agent'])?'iOS':/Linux/i.test(req.headers['user-agent'])?'Linux':'Other'});
  return user;
}
function setCookie(token, maxAge, secure) {
  return "locat_session=" + token + "; HttpOnly; SameSite=Strict; Path=/; Max-Age=" + maxAge + (secure ? "; Secure" : "");
}
import {deviceMedia} from './deviceMedia.mjs';
const deviceSources=deviceMedia(sessionUser,json,db);
const sessionSecurity=createSessionSecurityHandler({db,sessionUser,sessionToken:cookie,body,json,scrypt,serialized});
const phoneAlerts=process.env.LOCAT_EMBEDDED_PHONE==='1'&&host==='127.0.0.1'?createPhoneAlerts(db,()=>process.stdout.write('LOCAT_MESSAGE\n')):null;
const together=togetherSessions(db);
const deliveryTimer=localMatrix?setInterval(()=>{
 try{localMatrix.delivery.flush(db.scheduledAccess,(account,room,id)=>phoneAlerts?.sent(account,room,id));}
 catch{console.warn('Scheduled delivery temporarily unavailable');}
},5000):null;
deliveryTimer?.unref();
const schedule=localMatrix?(account,actor,binding,input)=>localMatrix.delivery.request(account,actor,binding,input,db.scheduledAccess):undefined;
const matrixGateway = createMatrixGateway({schedule,localMedia:!!localMatrix,phoneAlerts,provider:matrix,store:db.matrixBindings,conversations:db.matrixConversations,sessionUser,sessionToken:cookie,deviceActor:(req,userId,session)=>{const actor=verifyLinkProof(userId,session,req.headers['x-locat-device-proof']);db.link.owned(userId,actor);return actor;},body,json});
const matrixBinding = createMatrixBindingHandler({phoneAlerts,store:db.matrixBindings,provider:matrix,provisioner:matrixProvisioner,conversations:db.matrixConversations,body,json,audit:db.audit});
const linkHandler = createLinkHandler({store:db.link,sessionUser,sessionToken:cookie,body,json,audit:db.audit,connectivity,matrixBinding});
const privateHandler = createPrivateHandler({store:db.privateStore,sessionUser,sessionToken:cookie,body,json});
const remoteStatusHandler = createRemoteStatusHandler({sessionUser,json});
const adminHandler = createAdminHandler({db,sessionUser,body,json,scrypt,serialized,mediaLibrary,mediaAccess,mediaWatcher,cinemaHls,plexConnector,lanDiscovery,wakeOnLan,limiters:{auth:authLimit,userSearch:userSearchLimit,contacts:contactLimit,hlsStart:hlsStartLimit,wol:wolLimit,plex:plexLimit,mediaRefresh:mediaRefreshAccountLimit},config});
const ecosystemHandler = createEcosystemHandler({db,sessionUser,body,json,mediaLibrary});
import {privateTransferHandler} from './privateTransfers.mjs';
const handleTransfer=privateTransferHandler({db,sessionUser,json,limit:createRateLimiter(12,60000)});
const filesHandler = createFilesHandler({
  rootDir: process.env.LOCAT_FILES_DIR ?? (process.env.LOCAT_DATABASE_FILE ? join(dirname(resolve(process.env.LOCAT_DATABASE_FILE)), "SharedFiles") : "./server/data/SharedFiles"),
  sessionUser, body, json, audit: db.audit,
});
async function handle(req, res, config) {
  const trustedOrigin = requestOrigin(req, config);
  if (!trustedOrigin) return json(res, 403, { error: "Host not trusted" });
  const url = new URL(req.url ?? "/", trustedOrigin);
  if (req.method === "POST" && ["/api/auth/login", "/api/auth/register", "/api/auth/password", "/api/auth/close-account", "/api/auth/mfa/setup", "/api/auth/mfa/verify", "/api/auth/mfa/disable", "/api/auth/passkeys/register/options", "/api/auth/passkeys/register/verify", "/api/auth/passkeys/login/options", "/api/auth/passkeys/login/verify", "/api/server/setup"].includes(url.pathname)) {
    const retryAfter = authLimit(req.socket.remoteAddress ?? "unknown");
    if (retryAfter) return json(res, 429, { error: "Too many attempts. Try again later." }, { "Retry-After": String(retryAfter) });
  }
  if (url.pathname === "/api/server/setup" && req.method === "POST") {
    const peer = req.socket.remoteAddress?.replace(/^::ffff:/, "");
    const local = ["127.0.0.1","::1"].includes(peer) && ["127.0.0.1","localhost","[::1]"].includes(url.hostname);
    if (!local || config.proxy || req.headers.origin !== trustedOrigin || req.headers.forwarded || req.headers["x-forwarded-for"]) {
      return json(res,403,{error:"Open Locat Server on the host or through the private connection."});
    }
    const input = await body(req,4096);
    if (!db.validHostTicket(input?.ticket)) return json(res,403,{error:"Setup is locked. Reopen Locat Server on the host."});
    const {ticket, password, registrationMode} = input;
    const field = key => typeof input[key] === "string" ? input[key].trim() : "";
    const username = field("username").replace(/^@/,"").toLowerCase();
    const displayName = field("displayName") || username;
    const serverName = field("serverName");
    if (!/^[a-z0-9_]{3,32}$/.test(username) || !serverName || serverName.length>60 || displayName.length>80 ||
        !["closed","invite","approval"].includes(registrationMode) || typeof password !== "string" ||
        !password.trim() || password.length < Math.max(12,db.getServerSettings().minPasswordLength) || password.length>256) {
      return json(res,400,{error:"Check the server name, administrator details and access policy."});
    }
    const salt = randomBytes(16).toString("hex");
    const hash = (await scrypt(password,salt,64)).toString("hex");
    return serialized(async () => {
      if (!db.validHostTicket(ticket)) return json(res,403,{error:"Setup has closed. Sign in or reopen Locat Server."});
      if (db.userByName(username)) return json(res,409,{error:"Choose an unused username."});
      db.createFirstAdmin({id:randomBytes(16).toString("hex"),username,displayName,salt,hash},{ticket,serverName,registrationMode});
      return json(res,201,{ok:true});
    });
  }
  if (await sessionSecurity(req,res,url,trustedOrigin)) return;
  if(url.pathname==='/api/media/drive-health'&&req.method==='GET'){
    const user=sessionUser(req);
    if(!user||user.mustChangePassword||req.headers['x-locat-account']!==user.id)return json(res,403,{error:'Sign in required'});
    const health=await mediaLibrary.refresh({userId:user.id,healthOnly:true});
    if(sessionUser(req)?.id!==user.id)return json(res,401,{error:'Session changed'});
    return json(res,200,{libraries:health.libraries});
  }
  if(url.pathname==='/api/playback-resume'||url.pathname==='/api/device-catalog/forget'){
    const user=sessionUser(req);
    if(!user||user.mustChangePassword||req.headers['x-locat-account']!==user.id)return json(res,403,{error:'Account changed'});
    if(req.method==='GET'&&url.pathname==='/api/playback-resume')return json(res,200,db.playbackResume(user.id));
    if(req.method!=='POST'||req.headers.origin!==trustedOrigin)return json(res,403,{error:'Origin or method rejected'});
    const input=await body(req,1024);
    if(sessionUser(req)?.id!==user.id)return json(res,401,{error:'Session changed'});
    if(url.pathname.endsWith('/forget')){
      if(typeof input?.id!=='string'||!/^[a-f0-9-]{36}$/.test(input.id))return json(res,400,{error:'Invalid source'});
      db.forgetDeviceCatalog(user.id,input.id);
    }else{
      if(typeof input?.id!=='string'||!/^server:(?:[a-f0-9]{32}|[a-f0-9]{64})$/.test(input.id)||typeof input.seconds!=='number'||!Number.isFinite(input.seconds)||input.seconds<0||input.seconds>604800)return json(res,400,{error:'Invalid playback position'});
      const positions=db.playbackResume(user.id);
      if(!Object.hasOwn(positions,input.id)&&Object.keys(positions).length>=20000)return json(res,409,{error:'Playback history limit reached'});
      db.savePlaybackResume(user.id,input.id,input.seconds);
    }
    return json(res,200,{ok:true});
  }
  if(url.pathname==='/api/device-media'||url.pathname.startsWith('/api/device-media/'))return deviceSources.handle(req,res,url);
  if (await matrixGateway(req,res,url,trustedOrigin)) return;
  if (await linkHandler(req,res,url,trustedOrigin)) return;
  if (await privateHandler(req,res,url,trustedOrigin)) return;
  if (await remoteStatusHandler(req,res,url)) return;
  if (await adminHandler(req,res,url,trustedOrigin)) return;
  if (await ecosystemHandler(req,res,url,trustedOrigin)) return;
  if (await handleTransfer(req,res,url,trustedOrigin)) return;
  if (await filesHandler(req,res,url,trustedOrigin)) return;
  if (req.method === "POST" && url.pathname.startsWith("/api/media/clip/")) {
    const user = sessionUser(req);
    if (!user) return json(res, 401, { error: "Not authenticated" });
    if (req.headers.origin !== trustedOrigin) return json(res, 403, { error: "Origin mismatch" });
    const id = url.pathname.slice("/api/media/clip/".length);
    if (!/^[a-f0-9]{64}$/.test(id)) return json(res, 400, { error: "Invalid media ID" });
    const input = await authenticatedBody(req, user, 1024);
    const record = await mediaLibrary.resolveForUser(id, user.id);
    if (!record || record.kind !== "video") return json(res, 404, { error: "Video not found" });
    const clipData = await createMediaClip({ file: record.file, startSeconds: input?.startSeconds, durationSeconds: input?.durationSeconds });
    const safeName = record.name.replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 60) || "clip";
    db.audit(user.id, "media.clip.created");
    res.writeHead(200, {
      "Content-Type": "video/mp4",
      "Content-Disposition": `attachment; filename="${safeName}-clip.mp4"`,
      "Content-Length": String(clipData.length),
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "same-origin",
    });
    res.end(clipData);
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/server/info") {
    const unclaimed = process.env.LOCAT_REQUIRE_SETUP === "1" && !db.hasAdmin();
    const s = db.getServerSettings();
    return json(res, 200, { messagingAvailable: !!matrix, serverName: s.serverName, registrationMode: unclaimed ? "closed" : s.registrationMode, minPasswordLength: s.minPasswordLength, maintenanceMode: s.maintenanceMode, bannerMessage: s.bannerMessage, allowLocalMode: s.allowLocalMode, enableLanDiscovery: s.enableLanDiscovery, enableWol: s.enableWol, enablePlexBridge: s.enablePlexBridge, hasAdmin: db.hasAdmin() });
  }
  if (req.method === "GET" && url.pathname === "/.well-known/locat") return json(res,200,{
    app:'Locat',protocolVersion:1,serverId:db.serverId,serverName:db.getServerSettings().serverName,origin:trustedOrigin,lanMode:Boolean(config.lanMode),
    capabilities:{sameOriginApi:true,privateMessaging:!!matrix,federation:false,webSocket:true},
  },{'Access-Control-Allow-Origin':'*'});
  if (req.method === "GET" && url.pathname === "/api/ready") return json(res, 200, { app: "Locat", status: "ready" });
  if (url.pathname === "/api/diagnostics" && req.method === "GET") {
    const user=sessionUser(req);
    if (!user) return json(res, 401, { error: "Not authenticated" });
    const media = await mediaLibrary.refresh({userId:user.id});
    if(sessionUser(req)?.id!==user.id)return json(res,401,{error:"Session changed during media scan"});
    const hw = await detectHardwareEncoders();
    return json(res, 200, { app: "Locat", runtime: process.version, uptimeSeconds: Math.floor(process.uptime()), database: db.health(), tls: config.secure, tlsTermination: config.proxy ? "proxy" : config.tls ? "direct" : "none", serverId: db.serverId, origin: trustedOrigin, media: { libraries: media.libraries, itemCount: media.items.length, truncated: media.truncated, refreshedAt: media.refreshedAt, hlsSupported: true, hlsActiveSessions: cinemaHls.active, autoWatchActive: mediaWatcher.active, hwEncoders: hw.available, plexConfigured: plexConnector.configured }, lanDiscoveryActive: lanDiscovery.active, privateMessaging: matrix ? "configured; device verification required" : "not-enabled", nativeClients: "not-verified" });
  }
  if(url.pathname==='/api/media/shares'&&['GET','POST'].includes(req.method)){
    const user=sessionUser(req);if(!user)return json(res,401,{error:'Not authenticated'});
    if(req.method==='GET')return json(res,200,{libraries:mediaAccess.ownedLibraries(user.id)});
    if(req.headers.origin!==trustedOrigin)return json(res,403,{error:'Origin mismatch'});
    const retryAfter=mediaShareLimit(user.id);if(retryAfter)return json(res,429,{error:'Too many sharing changes. Retry later.'},{'Retry-After':String(retryAfter)});
    const input=await authenticatedBody(req,user,1024);
    if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!['libraryId','friendId','allowed'].includes(key)))return json(res,400,{error:'Invalid sharing decision'});
    mediaAccess.setShare(user.id,input.libraryId,input.friendId,input.allowed);
    return json(res,200,{libraries:mediaAccess.ownedLibraries(user.id)});
  }
  if (url.pathname === "/api/media/refresh" && req.method === "POST") {
    const user = sessionUser(req);
    if (!user) return json(res, 401, { error: "Not authenticated" });
    if (req.headers.origin !== trustedOrigin) return json(res, 403, { error: "Origin mismatch" });
    const retryAfter = mediaRefreshAccountLimit(user.id) || mediaRefreshGlobalLimit('shared-media-refresh');
    if (retryAfter) return json(res, 429, { error: 'Server media refresh is busy. Retry later.' }, { 'Retry-After': String(retryAfter) });
    const result = await mediaLibrary.refresh({ force: true,userId:user.id });
    if(sessionUser(req)?.id!==user.id)return json(res,401,{error:"Session changed during media scan"});
    db.audit(user.id, "media.library.refreshed");
    return json(res, 200, result);
  }
  if (url.pathname === "/api/media" && req.method === "GET") {
    const user=sessionUser(req);
    if (!user) return json(res, 401, { error: "Not authenticated" });
    const snapshot=await mediaLibrary.refresh({userId:user.id});
    if(sessionUser(req)?.id!==user.id)return json(res,401,{error:"Session changed during media scan"});
    return json(res,200,snapshot);
  }
  if (url.pathname.startsWith("/api/media/probe/") && req.method === "GET") {
    const user=sessionUser(req);
    if (!user) return json(res, 401, { error: "Not authenticated" });
    const id = url.pathname.slice("/api/media/probe/".length);
    if (!/^[a-f0-9]{64}$/.test(id)) return json(res, 400, { error: "Invalid media ID" });
    const result=await mediaLibrary.stream(req, res, id, { probeOnly: true,userId:user.id,validSession:()=>sessionUser(req)?.id===user.id });
    if(!res.destroyed)return json(res,200,result);
    return;
  }
  if (url.pathname === "/api/connect/lan-peers" && req.method === "GET") {
    const user = sessionUser(req);
    if (!user) return json(res, 401, { error: "Not authenticated" });
    if (!db.getServerSettings().enableLanDiscovery) return json(res, 200, { active: false, disabledByAdmin: true, peers: [] });
    return json(res, 200, { active: lanDiscovery.active, peers: lanDiscovery.list() });
  }
  if (url.pathname === "/api/media/plex/libraries" && req.method === "GET") {
    const user = sessionUser(req);
    if (!user) return json(res, 401, { error: "Not authenticated" });
    if (!db.getServerSettings().enablePlexBridge) return json(res, 403, { error: "Plex bridge is disabled by the administrator" });
    const retryAfter = plexLimit(user.id);
    if (retryAfter) return json(res, 429, { error: "Too many Plex requests. Retry later." }, { "Retry-After": String(retryAfter) });
    return json(res, 200, await plexConnector.listLibraries());
  }
  if (url.pathname === "/api/control/wol" && ["GET", "POST"].includes(req.method)) {
    const user = sessionUser(req);
    if (!user) return json(res, 401, { error: "Not authenticated" });
    if (!db.getServerSettings().enableWol) {
      if (req.method === "GET") return json(res, 200, { targets: [], disabledByAdmin: true });
      return json(res, 403, { error: "Wake-on-LAN is disabled by the administrator" });
    }
    if (req.method === "GET") return json(res, 200, { targets: wakeOnLan.list() });
    if (req.headers.origin !== trustedOrigin) return json(res, 403, { error: "Origin mismatch" });
    const retryAfter = wolLimit(user.id);
    if (retryAfter) return json(res, 429, { error: "Too many Wake-on-LAN requests. Retry later." }, { "Retry-After": String(retryAfter) });
    const input = await authenticatedBody(req, user, 256);
    if (!input || typeof input.id !== "string") return json(res, 400, { error: "Invalid wake target" });
    const result = await wakeOnLan.wake(input.id);
    db.audit(user.id, "control.wol.sent");
    return json(res, 200, result);
  }
  if (url.pathname === "/api/media/docs" && req.method === "GET") {
    const user = sessionUser(req);
    if (!user) return json(res, 401, { error: "Not authenticated" });
    return json(res, 200, { docs: await mediaLibrary.listDocs(user.id) });
  }
  if (url.pathname.startsWith("/api/media/doc/") && ["GET", "HEAD"].includes(req.method)) {
    const user = sessionUser(req);
    if (!user) return json(res, 401, { error: "Not authenticated" });
    const id = url.pathname.slice("/api/media/doc/".length);
    if (!/^[a-f0-9]{64}$/.test(id)) return json(res, 400, { error: "Invalid document ID" });
    if (!await mediaLibrary.streamDoc(req, res, id, user.id, () => sessionUser(req)?.id === user.id) && !res.destroyed) {
      return json(res, 404, { error: "Document not found" });
    }
    return;
  }
  if (url.pathname.startsWith("/api/media/lyrics/") && req.method === "GET") {
    const user = sessionUser(req);
    if (!user) return json(res, 401, { error: "Not authenticated" });
    const id = url.pathname.slice("/api/media/lyrics/".length);
    if (!/^[a-f0-9]{64}$/.test(id)) return json(res, 400, { error: "Invalid media ID" });
    const lyrics = await mediaLibrary.readLyrics(id, user.id);
    if (!lyrics) return json(res, 404, { error: "Lyrics not found" });
    return json(res, 200, { lyrics });
  }
  if (url.pathname === "/api/media/duplicates" && req.method === "GET") {
    const user = sessionUser(req);
    if (!user) return json(res, 401, { error: "Not authenticated" });
    if (user.role !== "admin") return json(res, 403, { error: "Admin access required" });
    return json(res, 200, await mediaLibrary.findDuplicates(user.id));
  }
  if (url.pathname === "/api/media/duplicates/delete" && req.method === "POST") {
    if (req.headers.origin !== trustedOrigin) return json(res, 403, { error: "Origin mismatch" });
    const user = sessionUser(req);
    if (!user) return json(res, 401, { error: "Not authenticated" });
    if (user.role !== "admin") return json(res, 403, { error: "Admin access required" });
    const input = await authenticatedBody(req, user, 1024);
    const id = typeof input?.id === "string" ? input.id : "";
    if (!/^[a-f0-9]{64}$/.test(id)) return json(res, 400, { error: "Invalid media ID" });
    const ok = await mediaLibrary.deleteDuplicate(id, user.id);
    if (!ok) return json(res, 404, { error: "File not found" });
    db.audit(user.id, "media.duplicate.deleted", "warn");
    return json(res, 200, { ok: true });
  }
  if (url.pathname.startsWith("/api/media/thumb/") && req.method === "GET") {
    const user = sessionUser(req);
    if (!user) return json(res, 401, { error: "Not authenticated" });
    const id = url.pathname.slice("/api/media/thumb/".length);
    if (!/^[a-f0-9]{64}$/.test(id)) return json(res, 400, { error: "Invalid media ID" });
    const jpg = await mediaLibrary.thumbnail(id, user.id);
    if (!jpg) return json(res, 404, { error: "Thumbnail unavailable" });
    res.writeHead(200, { "Content-Type": "image/jpeg", "Content-Length": String(jpg.length), "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "same-origin", "Cross-Origin-Resource-Policy": "same-origin" });
    res.end(jpg);
    return;
  }
  if (url.pathname.startsWith("/api/media/subtitles/") && req.method === "GET") {
    const user = sessionUser(req);
    if (!user) return json(res, 401, { error: "Not authenticated" });
    const parts = url.pathname.slice("/api/media/subtitles/".length).split("/");
    if (!/^[a-f0-9]{64}$/.test(parts[0])) return json(res, 400, { error: "Invalid media ID" });
    if (parts.length === 1) {
      const subtitles = await mediaLibrary.listSubtitles(parts[0], user.id);
      if (!subtitles) return json(res, 404, { error: "Media not found" });
      return json(res, 200, { subtitles });
    }
    if (parts.length === 2 && /^(0|[1-9]\d?)$/.test(parts[1])) {
      const vtt = await mediaLibrary.readSubtitle(parts[0], Number(parts[1]), user.id);
      if (!vtt) return json(res, 404, { error: "Subtitle not found" });
      res.writeHead(200, { "Content-Type": "text/vtt; charset=utf-8", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "same-origin", "Cross-Origin-Resource-Policy": "same-origin" });
      res.end(vtt);
      return;
    }
    return json(res, 400, { error: "Invalid subtitle path" });
  }
  if (url.pathname.startsWith("/api/media/hls/")) {
    const user = sessionUser(req);
    if (!user) return json(res, 401, { error: "Not authenticated" });
    const rest = url.pathname.slice("/api/media/hls/".length).split("/");
    if (req.method === "POST" && rest.length === 1 && /^[a-f0-9]{64}$/.test(rest[0])) {
      if (req.headers.origin !== trustedOrigin) return json(res, 403, { error: "Origin mismatch" });
      const retryAfter = hlsStartLimit(user.id);
      if (retryAfter) return json(res, 429, { error: "Too many HLS session requests. Try again later." }, { "Retry-After": String(retryAfter) });
      const input = await authenticatedBody(req, user, 1024);
      if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some(key => !["mode", "height", "audioIndex", "startSeconds"].includes(key))) {
        return json(res, 400, { error: "Invalid HLS playback request" });
      }
      const record = await mediaLibrary.resolveForUser(rest[0], user.id);
      if (!record || record.kind !== "video") return json(res, 404, { error: "Media not found" });
      const result = await cinemaHls.start({
        file: record.file,
        root: record.root,
        userId: user.id,
        mode: input.mode ?? "transcode",
        height: input.height ?? 1080,
        audioIndex: input.audioIndex ?? null,
        startSeconds: input.startSeconds ?? 0,
        validAccess: () => { try { return sessionUser(req)?.id === user.id && mediaAccess.authorize(record.root, user.id); } catch { return false; } },
      });
      return json(res, 201, result);
    }
    if (req.method === "GET" && rest.length === 2) {
      const asset = await cinemaHls.readAsset(rest[0], rest[1], user.id);
      res.writeHead(200, {
        "Content-Type": asset.contentType,
        "Content-Length": String(asset.size),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "same-origin",
        "Cross-Origin-Resource-Policy": "same-origin",
      });
      res.end(asset.data);
      return;
    }
    if (req.method === "GET" && rest.length === 1) {
      const status = cinemaHls.status(rest[0], user.id);
      if (!status) return json(res, 404, { error: "HLS session not found" });
      return json(res, 200, status);
    }
    if (req.method === "DELETE" && rest.length === 1) {
      if (req.headers.origin !== trustedOrigin) return json(res, 403, { error: "Origin mismatch" });
      await cinemaHls.stop(rest[0], user.id);
      return json(res, 200, { ok: true });
    }
    return json(res, 404, { error: "HLS endpoint not found" });
  }
  if (url.pathname.startsWith("/api/media/stream/") && ["GET", "HEAD"].includes(req.method)) {
    const user=sessionUser(req);
    if (!user) return json(res, 401, { error: "Not authenticated" });
    const id = url.pathname.slice("/api/media/stream/".length);
    if (!/^[a-f0-9]{64}$/.test(id)) return json(res, 400, { error: "Invalid media ID" });
    const mode = url.searchParams.get("mode") ?? "direct";
    const audio = url.searchParams.get("audio");
    const start = url.searchParams.get("start");
    const height = url.searchParams.get("height");
    if(height!==null&&(mode!=='transcode'||!['2160','1440','1080','720','480','360','240','144'].includes(height)))return json(res,400,{error:'Invalid conversion resolution'});
    if ([...url.searchParams.keys()].some(key => !['mode','audio','start','request','height'].includes(key) || url.searchParams.getAll(key).length !== 1)
      || (url.searchParams.has('request') && !/^[a-zA-Z0-9-]{1,64}$/.test(url.searchParams.get('request')))) return json(res,400,{error:'Invalid playback query'});
    if (start !== null && (!/^(0|[1-9]\d{0,4})$/.test(start) || Number(start) > 86400 || mode === "direct")) return json(res, 400, { error: "Invalid conversion start position" });
    if(mode==="remux"&&Number(start)>0)return json(res,400,{error:"Remux seeking requires H.264/AAC conversion"});
    if (!["direct", "remux", "transcode"].includes(mode) || (audio !== null && (!/^\d{1,3}$/.test(audio) || mode === "direct"))) return json(res, 400, { error: "Invalid playback mode or audio track" });
    return mediaLibrary.stream(req, res, id, { userId:user.id,validSession:()=>sessionUser(req)?.id===user.id,mode, audioIndex: audio === null ? null : Number(audio), startSeconds: start === null ? 0 : Number(start), maxHeight:height===null?1080:Number(height) });
  }
  if (req.method === "GET" && url.pathname === "/api/remote/policy") {
    const user = sessionUser(req);
    if (!user) return json(res, 401, { error: "Not authenticated" });
    const session = cookie(req);
    const actor = verifyLinkProof(user.id, session, req.headers["x-locat-device-proof"]);
    db.link.owned(user.id, actor);
    return json(res, 200, { allowUnattended: db.getMetadata(`remote:unattended:${user.id}:${actor}`) === "1" });
  }
  if (req.method === "POST" && url.pathname === "/api/remote/policy") {
    if (req.headers.origin !== trustedOrigin) return json(res, 403, { error: "Origin mismatch" });
    const user = sessionUser(req);
    if (!user) return json(res, 401, { error: "Not authenticated" });
    const session = cookie(req);
    const actor = verifyLinkProof(user.id, session, req.headers["x-locat-device-proof"]);
    db.link.owned(user.id, actor);
    const input = await authenticatedBody(req, user);
    const allow = input?.allowUnattended === true;
    db.setMetadata(`remote:unattended:${user.id}:${actor}`, allow ? "1" : "0");
    db.audit(user.id, allow ? "remote.unattended.enabled" : "remote.unattended.disabled", "warn");
    return json(res, 200, { ok: true, allowUnattended: allow });
  }
  if (req.method === "GET" && url.pathname === "/api/calls/ice") {
    const user = sessionUser(req);
    if (!user) return json(res, 401, { error: "Not authenticated" });
    return json(res, 200, connectivity.issue());
  }
  if (req.method === "GET" && url.pathname === "/api/calls") {
    const user = sessionUser(req);
    if (!user) return json(res, 401, { error: "Not authenticated" });
    return json(res, 200, callStore.listForUser(user.id));
  }
  if (req.method === "GET" && url.pathname === "/api/calls/signals") {
    const user = sessionUser(req);
    if (!user) return json(res, 401, { error: "Not authenticated" });
    const id = url.searchParams.get("id") ?? "";
    const since = Number(url.searchParams.get("since") ?? "0") || 0;
    return json(res, 200, callStore.pullSignals(user.id, id, since));
  }
  if(url.pathname==='/api/together'&&req.method==='POST'){
    const user=sessionUser(req);
    if(!user||req.headers.origin!==trustedOrigin||req.headers['x-locat-account']!==user.id)return json(res,403,{error:'Account changed'});
    const input=await authenticatedBody(req,user,4096);
    const result=together.request(user.id,input);
    return result?json(res,200,result):json(res,403,{error:'Session unavailable. Check the contact or rejoin.'});
  }
  if(url.pathname==='/api/room-storage'&&req.method==='POST'){
    const user=sessionUser(req);
    if(!user||req.headers.origin!==trustedOrigin||req.headers['x-locat-account']!==user.id)return json(res,403,{error:'Account changed'});
    if(!localMatrix)return json(res,409,{error:'External homeserver controls retention.'});
    const input=await authenticatedBody(req,user,32000);
    try{return json(res,200,localMatrix.storage.request(db.messagingIdentity(user.id),user.role==='admin',input));}
    catch{return json(res,403,{error:'Storage change unavailable. Refresh and check membership or pending consent.'});}
  }
  if (url.pathname==='/api/covered' && req.method==='POST'){
    if(req.headers.origin!==trustedOrigin)return json(res,403,{error:'Origin mismatch'});
    const user=sessionUser(req);
    if(!user||req.headers['x-locat-account']!==user.id)return json(res,403,{error:'Account changed'});
    const input=await authenticatedBody(req,user,16000);
    if(typeof input?.peer!=='string'||!db.acceptedContact(user.id,input.peer)||db.blocked(user.id,input.peer))return json(res,403,{error:'Accepted contact required'});
    if(input.op==='cover'&&Number.isInteger(input.views)&&input.views>=1&&input.views<=99&&typeof input.payload==='string'&&/^[A-Za-z0-9+/]{38,14000}={0,2}$/.test(input.payload)){
      const id=db.cover(user.id,input.peer,input.payload,input.views);
      return id?json(res,201,{id}):json(res,429,{error:'Private message storage full'});
    }
    if(input.op==='reveal'&&typeof input.id==='string'&&/^[a-f0-9]{48}$/.test(input.id)){
      const row=db.reveal(input.id,input.peer,user.id);
      return row?json(res,200,row):json(res,410,{error:'Expired or no views left.'});
    }
    return json(res,400,{error:'Invalid private message'});
  }
  if (["/api/calls/start", "/api/calls/respond", "/api/calls/end", "/api/calls/signal"].includes(url.pathname) && req.method === "POST") {
    if (req.headers.origin !== trustedOrigin) return json(res, 403, { error: "Origin mismatch" });
    const user = sessionUser(req);
    if (!user) return json(res, 401, { error: "Not authenticated" });
    const input = await authenticatedBody(req, user, 32768);
    if (!input || typeof input !== "object" || Array.isArray(input)) return json(res, 400, { error: "Invalid request" });
    if (url.pathname === "/api/calls/start") {
      return json(res, 201, { call: callStore.startCall(user.id, String(input.calleeId ?? ""), String(input.kind ?? "audio")) });
    }
    if (url.pathname === "/api/calls/respond") {
      return json(res, 200, { call: callStore.respondCall(user.id, String(input.id ?? ""), input.accept === true) });
    }
    if (url.pathname === "/api/calls/end") {
      return json(res, 200, callStore.endCall(user.id, String(input.id ?? "")));
    }
    return json(res, 200, callStore.pushSignal(user.id, String(input.id ?? ""), String(input.kind ?? ""), input.payload));
  }
  if (req.method === "GET" && url.pathname === "/api/auth/passkeys") {
    const user = sessionUser(req);
    if (!user) return json(res, 401, { error: "Not authenticated" });
    return json(res, 200, { passkeys: db.listPasskeys(user.id) });
  }
  if (["/api/auth/passkeys/register/options", "/api/auth/passkeys/register/verify", "/api/auth/passkeys/delete"].includes(url.pathname) && req.method === "POST") {
    if (req.headers.origin !== trustedOrigin) return json(res, 403, { error: "Origin mismatch" });
    const user = sessionUser(req);
    if (!user) return json(res, 401, { error: "Not authenticated" });
    const input = await authenticatedBody(req, user);
    if (!input || typeof input !== "object" || Array.isArray(input)) return json(res, 400, { error: "Invalid request" });
    if (url.pathname === "/api/auth/passkeys/register/options") {
      const existing = db.listPasskeys(user.id);
      const { challengeId, challenge } = passkeyChallenges.issue({ kind: "register", userId: user.id });
      return json(res, 200, {
        challengeId,
        options: {
          challenge,
          rp: { name: "Locat", id: url.hostname },
          user: { id: toBase64Url(Buffer.from(user.id, "utf8")), name: user.username, displayName: user.displayName },
          pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
          excludeCredentials: existing.map(p => ({ type: "public-key", id: p.id })),
          authenticatorSelection: { residentKey: "preferred", userVerification: "preferred" },
          timeout: 60000,
          attestation: "none",
        },
      });
    }
    if (url.pathname === "/api/auth/passkeys/register/verify") {
      const entry = passkeyChallenges.consume(input.challengeId, "register");
      if (!entry || entry.userId !== user.id) return json(res, 400, { error: "Passkey registration challenge expired or invalid" });
      const label = typeof input.label === "string" && input.label.trim() ? input.label.trim().slice(0, 60) : "Passkey";
      const verified = verifyPasskeyRegistration({
        attestationObjectB64: input.attestationObject,
        clientDataJsonB64: input.clientDataJSON,
        expectedChallenge: entry.challenge,
        expectedOrigin: trustedOrigin,
        expectedRpId: url.hostname,
      });
      if (db.getPasskey(verified.credentialId)) return json(res, 409, { error: "This passkey is already registered" });
      db.addPasskey({ id: verified.credentialId, userId: user.id, label, publicKeySpki: verified.publicKeySpki, alg: verified.alg, signCount: verified.signCount });
      return json(res, 201, { ok: true, passkeys: db.listPasskeys(user.id) });
    }
    const id = typeof input.id === "string" ? input.id.trim() : "";
    if (!id) return json(res, 400, { error: "Invalid passkey ID" });
    db.deletePasskey(id, user.id);
    return json(res, 200, { ok: true, passkeys: db.listPasskeys(user.id) });
  }
  if (["/api/auth/passkeys/login/options", "/api/auth/passkeys/login/verify"].includes(url.pathname) && req.method === "POST") {
    if (req.headers.origin !== trustedOrigin) return json(res, 403, { error: "Origin mismatch" });
    const input = await body(req);
    if (!input || typeof input !== "object" || Array.isArray(input)) return json(res, 400, { error: "Invalid request" });
    if (url.pathname === "/api/auth/passkeys/login/options") {
      const handle = typeof input.username === "string" ? input.username.trim().toLowerCase().replace(/^@/, "") : "";
      const targetUser = handle && /^[a-z0-9_]{3,32}$/.test(handle) ? db.userByName(handle) : null;
      const allowCredentials = targetUser ? db.listPasskeys(targetUser.id).map(p => ({ type: "public-key", id: p.id })) : [];
      const { challengeId, challenge } = passkeyChallenges.issue({ kind: "login", userId: targetUser?.id ?? null });
      return json(res, 200, {
        challengeId,
        options: {
          challenge,
          rpId: url.hostname,
          ...(allowCredentials.length > 0 ? { allowCredentials } : {}),
          userVerification: "preferred",
          timeout: 60000,
        },
      });
    }
    const entry = passkeyChallenges.consume(input.challengeId, "login");
    if (!entry) return json(res, 400, { error: "Passkey sign-in challenge expired or invalid" });
    const credId = typeof input.credentialId === "string" ? input.credentialId.trim() : "";
    const passkey = credId ? db.getPasskey(credId) : null;
    if (!passkey || (entry.userId && passkey.userId !== entry.userId)) return json(res, 401, { error: "Unknown passkey" });
    const user = db.userById(passkey.userId);
    if (!user) return json(res, 401, { error: "Unknown account" });
    if (user.status === "pending") return json(res, 403, { error: "Your account is awaiting administrator approval" });
    if (user.status === "disabled") return json(res, 403, { error: "This account has been disabled" });
    if (input.adminOnly === true && user.role !== "admin") return json(res, 403, { error: "This account does not have administrator access" });
    const settings = db.getServerSettings();
    if (settings.maintenanceMode && user.role !== "admin") return json(res, 503, { error: "Server is currently in maintenance mode. Administrators can still sign in." });
    const { nextSignCount } = verifyPasskeyAssertion({
      authenticatorDataB64: input.authenticatorData,
      clientDataJsonB64: input.clientDataJSON,
      signatureB64: input.signature,
      expectedChallenge: entry.challenge,
      expectedOrigin: trustedOrigin,
      expectedRpId: url.hostname,
      storedPublicKeySpki: passkey.publicKeySpki,
      storedAlg: passkey.alg,
      storedSignCount: passkey.signCount,
    });
    return serialized(async () => {
      const token = randomBytes(32).toString("hex");
      const sessionMs = (settings.sessionTimeoutHours ?? 168) * 3600 * 1000;
      db.touchPasskey(passkey.id, nextSignCount);
      db.recordLogin(user.id);
      db.audit(user.id, input.adminOnly === true ? "login.passkey.admin.succeeded" : "login.passkey.succeeded");
      db.addSession(createHash("sha256").update(token).digest("hex"), user.id, Date.now() + sessionMs);
      return json(res, 200, { user: publicUser(db.userById(user.id)) }, { "Set-Cookie": setCookie(token, Math.floor(sessionMs / 1000), config.secure) });
    });
  }
  if (req.method === "GET" && url.pathname === "/api/auth/mfa") {
    const user = sessionUser(req);
    if (!user) return json(res, 401, { error: "Not authenticated" });
    return json(res, 200, db.mfaStatus(user.id));
  }
  if (["/api/auth/mfa/setup", "/api/auth/mfa/verify", "/api/auth/mfa/disable"].includes(url.pathname) && req.method === "POST") {
    if (req.headers.origin !== trustedOrigin) return json(res, 403, { error: "Origin mismatch" });
    const user = sessionUser(req);
    if (!user) return json(res, 401, { error: "Not authenticated" });
    const input = await authenticatedBody(req, user);
    if (!input || typeof input !== "object" || Array.isArray(input)) return json(res, 400, { error: "Invalid request" });
    if (url.pathname === "/api/auth/mfa/setup") {
      const { currentPassword } = input;
      if (typeof currentPassword !== "string" || !currentPassword || currentPassword.length > 256) return json(res, 400, { error: "Enter your current password" });
      const candidate = await scrypt(currentPassword, user.salt, 64);
      if (!timingSafeEqual(candidate, Buffer.from(user.hash, "hex"))) return json(res, 401, { error: "Invalid credentials" });
      const secret = generateTotpSecret();
      db.mfaBeginSetup(user.id, secret);
      return json(res, 200, { secret, otpauthUri: totpOtpAuthUri(secret, user.username) });
    }
    if (url.pathname === "/api/auth/mfa/verify") {
      const mfa = db.mfaSecret(user.id);
      if (!mfa || mfa.enabled) return json(res, 400, { error: "No pending two-factor setup found" });
      if (!verifyTotpCode(mfa.secret, input.code)) return json(res, 400, { error: "Invalid 6-digit authenticator code" });
      db.mfaEnable(user.id);
      return json(res, 200, { ok: true, enabled: true });
    }
    const { currentPassword, code } = input;
    if (typeof currentPassword !== "string" || !currentPassword || currentPassword.length > 256) return json(res, 400, { error: "Enter your current password" });
    const candidate = await scrypt(currentPassword, user.salt, 64);
    if (!timingSafeEqual(candidate, Buffer.from(user.hash, "hex"))) return json(res, 401, { error: "Invalid credentials" });
    const mfa = db.mfaSecret(user.id);
    if (mfa?.enabled && !verifyTotpCode(mfa.secret, code)) return json(res, 401, { error: "Invalid 6-digit authenticator code" });
    db.mfaDisable(user.id);
    return json(res, 200, { ok: true, enabled: false });
  }
  if (url.pathname === "/api/profile/avatar" && req.method === "POST") {
    if (req.headers.origin !== trustedOrigin) return json(res, 403, { error: "Origin mismatch" });
    const user = sessionUser(req);
    if (!user) return json(res, 401, { error: "Not authenticated" });
    const input = await authenticatedBody(req, user, 200_000);
    if (!input || typeof input !== "object" || Array.isArray(input) || typeof input.avatarDataUrl !== "string") return json(res, 400, { error: "Invalid avatar payload" });
    const raw = input.avatarDataUrl.trim();
    if (raw !== "" && (!/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(raw) || raw.length > 140_000)) {
      return json(res, 400, { error: "Avatar must be a PNG, JPEG, or WebP image under 100 KiB" });
    }
    db.updateAvatar(user.id, raw);
    return json(res, 200, { user: publicUser(db.userById(user.id)) });
  }
  if (req.method === "GET" && url.pathname === "/api/auth/me") {
    const user = sessionUser(req);
    return json(res, user ? 200 : 401, user ? { user: publicUser(user) } : { error: "Not authenticated" });
  }
  if (url.pathname === "/api/contacts" && req.method === "GET") {
    const user = sessionUser(req);
    if (!user) return json(res, 401, { error: "Not authenticated" });
    const contacts = db.contacts(user.id).map(row => ({ user: publicUser(db.userById(row.lowId === user.id ? row.highId : row.lowId),user.id), status: row.status, direction: row.requesterId === user.id ? "outgoing" : "incoming" }));
    const blocked = db.blocks(user.id).map(row => publicUser(db.userById(row.blockedId),user.id));
    return json(res, 200, { contacts, blocked });
  }
  if (["/api/contacts/request", "/api/contacts/respond", "/api/contacts/block", "/api/contacts/cancel", "/api/contacts/remove"].includes(url.pathname) && req.method === "POST") {
    if (req.headers.origin !== trustedOrigin) return json(res, 403, { error: "Origin mismatch" });
    const user = sessionUser(req);
    if (!user) return json(res, 401, { error: "Not authenticated" });
    const retryAfter = contactLimit(user.id);
    if (retryAfter) return json(res, 429, { error: "Too many contact actions. Try again later." }, { "Retry-After": String(retryAfter) });
    const input = await authenticatedBody(req,user);
    if (!input || typeof input.userId !== "string" || !/^[a-f0-9]{32}$/.test(input.userId) || input.userId === user.id) return json(res, 400, { error: "Invalid contact" });
    if (!db.userById(input.userId)) return json(res, 404, { error: "Contact unavailable" });
    if (url.pathname === "/api/contacts/block") {
      if (typeof input.blocked !== "boolean") return json(res, 400, { error: "Invalid block state" });
      if(input.blocked)localMatrix?.delivery.detach(db.matrixConversations.roomForPair(user.id,input.userId));
      db.block(user.id, input.userId, input.blocked);
      db.audit(user.id, input.blocked ? "contact.blocked" : "contact.unblocked");
      return json(res, 200, { ok: true });
    }
    if (db.blocked(user.id, input.userId)) return json(res, 403, { error: "Contact unavailable" });
    if (url.pathname === "/api/contacts/cancel" || url.pathname === "/api/contacts/remove") {
      if(url.pathname==="/api/contacts/remove")localMatrix?.delivery.detach(db.matrixConversations.roomForPair(user.id,input.userId));
      const result=url.pathname==="/api/contacts/cancel"?db.cancelContact(user.id,input.userId):db.removeContact(user.id,input.userId);
      if(!result.changes)return json(res,404,{error:"Matching contact relationship not found"});
      db.audit(user.id,url.pathname==="/api/contacts/cancel"?"contact.request.cancelled":"contact.removed");return json(res,200,{ok:true});
    }
    if (url.pathname === "/api/contacts/request") {
      if(!db.userById(input.userId).allowContactRequests && !db.acceptedContact(user.id,input.userId))return json(res,403,{error:"This account is not accepting new contact requests"});
      db.requestContact(user.id,input.userId);
    }
    else {
      if (typeof input.accept !== "boolean") return json(res, 400, { error: "Invalid response" });
      if (!db.respondContact(user.id, input.userId, input.accept).changes) return json(res, 404, { error: "Incoming request not found" });
    }
    return json(res, 200, { ok: true });
  }
  if(url.pathname==='/api/profile/privacy'&&['GET','POST'].includes(req.method)){
    const user=sessionUser(req);if(!user)return json(res,401,{error:'Not authenticated'});
    if(req.method==='POST'){
      if(req.headers.origin!==trustedOrigin)return json(res,403,{error:'Origin mismatch'});const input=await authenticatedBody(req,user);
      if(!input||Object.keys(input).some(key=>!['profileVisibility','usernameVisibility','allowContactRequests'].includes(key))||!['everyone','contacts','nobody'].includes(input.profileVisibility)||!['everyone','contacts','nobody'].includes(input.usernameVisibility)||typeof input.allowContactRequests!=='boolean')return json(res,400,{error:'Invalid privacy settings'});
      db.savePrivacy(user.id,input.profileVisibility,input.usernameVisibility,input.allowContactRequests);db.audit(user.id,'profile.privacy.changed');
    }
    const latest=db.userById(user.id);return json(res,200,{profileVisibility:latest.profileVisibility,usernameVisibility:latest.usernameVisibility,allowContactRequests:!!latest.allowContactRequests});
  }
  if (url.pathname === "/api/security/events" && req.method === "GET") {
    const user = sessionUser(req);
    if(!user)return json(res,401,{error:"Not authenticated"});
    return json(res,200,db.auditPage(user.id,parseAuditQuery(url.searchParams)));
  }
  if (url.pathname === "/api/preferences" && ["GET", "POST"].includes(req.method)) {
    if (req.method === "POST" && req.headers.origin !== trustedOrigin) return json(res, 403, { error: "Origin mismatch" });
    const user = sessionUser(req);
    if (!user) return json(res, 401, { error: "Not authenticated" });
    if (req.method === "GET") return json(res, 200, { preferences: db.preferences(user.id) });
    const input = await authenticatedBody(req,user);
    const allowed = { theme: ["obsidian", "graphite", "daylight", "system"], textScale: ["default", "large", "xl"], motion: ["system", "reduced"], startup: ["messages", "home"], density: ["comfortable", "compact"] };
    if (!input || typeof input !== "object" || Array.isArray(input) || Object.entries(input).some(([key, value]) => !allowed[key]?.includes(value))) return json(res, 400, { error: "Invalid preferences" });
    const preferences = { ...db.preferences(user.id), ...input };
    db.savePreferences(user.id, preferences);
    return json(res, 200, { preferences });
  }
  if (url.pathname === "/api/auth/sessions" && req.method === "GET") {
    const user = sessionUser(req);
    if (!user) return json(res, 401, { error: "Not authenticated" });
    const currentHash = createHash("sha256").update(cookie(req)).digest("hex");
    return json(res, 200, { sessions: db.sessions(user.id, Date.now()).map(s => ({ ...s, current: s.id === currentHash })) });
  }
  if (["/api/auth/sessions/revoke", "/api/auth/password", "/api/auth/close-account", "/api/profile"].includes(url.pathname) && req.method === "POST") {
    if (req.headers.origin !== trustedOrigin) return json(res, 403, { error: "Origin mismatch" });
    const user = sessionUser(req);
    if (!user) return json(res, 401, { error: "Not authenticated" });
    const input = await authenticatedBody(req,user);
    if (!input || typeof input !== "object" || Array.isArray(input)) return json(res, 400, { error: "Invalid request" });
    if (url.pathname === "/api/auth/sessions/revoke") {
      if (typeof input.id !== "string" || !/^[a-f0-9]{64}$/.test(input.id)) return json(res, 400, { error: "Invalid session ID" });
      const revoked = db.revokeOwnedSession(input.id, user.id);
      if (revoked.changes) db.audit(user.id, "session.revoked", "warn");
      return json(res, 200, { ok: true });
    }
    if (url.pathname === "/api/profile") {
      const displayName = typeof input.displayName === "string" ? input.displayName.trim() : "";
      if (!displayName || displayName.length > 80) return json(res, 400, { error: "Invalid display name" });
      const bio = input.bio === undefined ? user.bio : typeof input.bio === "string" ? input.bio.trim() : null;
      if (bio === null || bio.length > 500 || Object.keys(input).some(key => !["displayName", "bio"].includes(key))) return json(res, 400, { error: "Invalid profile; bio is limited to 500 characters" });
      db.updateProfile(user.id, displayName, bio);
      return json(res, 200, { user: publicUser(db.userById(user.id)) });
    }
    if (url.pathname === "/api/auth/close-account") {
      const { currentPassword, confirm } = input;
      if (confirm !== "CLOSE") return json(res, 400, { error: "Type CLOSE to confirm account closure" });
      if (typeof currentPassword !== "string" || !currentPassword || currentPassword.length > 256) return json(res, 400, { error: "Invalid password" });
      const candidate = await scrypt(currentPassword, user.salt, 64);
      if (!timingSafeEqual(candidate, Buffer.from(user.hash, "hex"))) return json(res, 401, { error: "Invalid credentials" });
      const sessionHash = createHash("sha256").update(cookie(req)).digest("hex");
      return serialized(async () => {
        if (req.aborted || res.destroyed) throw Object.assign(new Error("Account closure disconnected"), { status: 401 });
        db.closeOwnedAccount(user.id, { sessionHash, expectedPasswordHash: user.hash });
        return json(res, 200, { ok: true }, { "Set-Cookie": setCookie("", 0, config.secure) });
      });
    }
    const minPwdLen = db.getServerSettings().minPasswordLength;
    const { currentPassword, newPassword } = input;
    if (typeof currentPassword !== "string" || currentPassword.length > 256 || typeof newPassword !== "string" || newPassword.length < minPwdLen || newPassword.length > 256) return json(res, 400, { error: `Invalid password; new password must be ${minPwdLen}–256 characters` });
    const candidate = await scrypt(currentPassword, user.salt, 64);
    if (!timingSafeEqual(candidate, Buffer.from(user.hash, "hex"))) return json(res, 401, { error: "Invalid credentials" });
    const salt = randomBytes(16).toString("hex");
    const hash = (await scrypt(newPassword, salt, 64)).toString("hex");
    const sessionHash=createHash('sha256').update(cookie(req)).digest('hex');
    return serialized(async () => {
      if(req.aborted||res.destroyed)throw Object.assign(new Error('Password change disconnected'),{status:401});
      db.changePassword(user.id, salt, hash, {sessionHash,expectedPasswordHash:user.hash});
      return json(res, 200, { ok: true }, { "Set-Cookie": setCookie("", 0, config.secure) });
    });
  }
  if (req.method === "GET" && url.pathname === "/api/users/search") {
    const viewer = sessionUser(req);
    if (!viewer) return json(res, 401, { error: "Not authenticated" });
    const retryAfter = userSearchLimit(viewer.id);
    if (retryAfter) return json(res, 429, { error: "Too many directory searches. Try again later." }, { "Retry-After": String(retryAfter) });
    const query = localDiscoveryQuery(url.searchParams.get("q") ?? "",config.origin);
    const code = /^(?:lc-)?([1-9][0-9]{3})$/.exec(query)?.[1];
    if (!code && !/^[a-z0-9_]{3,32}$/.test(query)) return json(res, 400, { error: "Search requires an exact username or LC-1234 identity" });
    const found = code ? db.userByCode(code) : db.userByName(query);
    const users = found && found.id !== viewer.id && !db.blocked(viewer.id, found.id) && (code || visibleTo(found,viewer.id,found.usernameVisibility)) ? [publicUser(found,viewer.id)] : [];
    return json(res, 200, { users });
  }
  // The old opaque-envelope experiment is preserved in SQLite, but is not a reviewed messaging protocol.
  // Enforce the messaging gate at the API as well as the UI; no deployment flag bypasses it.
  if (url.pathname === '/api/messages' && ['GET','POST'].includes(req.method)) {
    if(req.method==='POST'&&req.headers.origin!==trustedOrigin)return json(res,403,{error:'Origin mismatch'});
    if(!sessionUser(req))return json(res,401,{error:'Not authenticated'});
    return json(res,501,{error:'Private messaging requires the reviewed E2EE integration, which is not enabled.',code:'MESSAGING_SECURITY_GATE'});
  }
  if (req.method === "POST" && ["/api/auth/register", "/api/auth/login", "/api/auth/logout"].includes(url.pathname)) {
    // Same-origin requests only. Non-browser clients must supply a trusted Origin for state changes.
    const origin = req.headers.origin;
    const expected = trustedOrigin;
    if (origin !== expected) return json(res, 403, { error: "Origin mismatch" });
    if (url.pathname === "/api/auth/logout") {
      await serialized(async () => {
        const token = cookie(req);
        if (token) {
          const digest = createHash("sha256").update(token).digest("hex");
          db.revokeSession(digest);
        }
      });
      return json(res, 200, { ok: true }, { "Set-Cookie": setCookie("", 0, config.secure) });
    }
    const input = await body(req);
    if (!input || typeof input !== "object" || Array.isArray(input)) return json(res, 400, { error: "Invalid request" });
    const handle = typeof input.username === "string" ? input.username.trim().toLowerCase() : "";
    const username = url.pathname === "/api/auth/login" ? handle.replace(/^@/, "") : handle;
    const password = typeof input.password === "string" ? input.password : "";
    if (!/^[a-z0-9_]{3,32}$/.test(username) || password.length < 1 || password.length > 256) {
      return json(res, 400, { error: "Enter a valid username (3–32 letters, digits or underscores) and password" });
    }
    if (url.pathname === "/api/auth/register") {
      const settings = db.getServerSettings();
      if (settings.registrationMode === "closed" || (process.env.LOCAT_REQUIRE_SETUP === "1" && !db.hasAdmin())) {
        return json(res, 403, { error: "New account registrations are currently closed by the administrator" });
      }
      if (password.length < settings.minPasswordLength) {
        return json(res, 400, { error: `Username must be 3–32 letters, digits or underscores; password must be ${settings.minPasswordLength}–256 characters` });
      }
      const displayName = typeof input.displayName === "string" ? input.displayName.trim() : "";
      if (!displayName || displayName.length > 80) return json(res, 400, { error: "Invalid display name" });
      const inviteCode = typeof input.inviteCode === "string" ? input.inviteCode.trim() : "";
      return serialized(async () => {
        if (db.getServerSettings().registrationMode !== settings.registrationMode) return json(res,409,{error:"Registration policy changed. Please try again."});
        if (db.userByName(username)) return json(res, 409, { error: "Username unavailable" });
        if (settings.registrationMode === "invite") {
          if (!inviteCode || !db.consumeInvite(hashInviteCode(inviteCode))) {
            return json(res, 403, { error: "A valid invite code is required to register on this server" });
          }
        }
        const status = settings.registrationMode === "approval" ? "pending" : "active";
        const salt = randomBytes(16).toString("hex");
        const hash = (await scrypt(password, salt, 64)).toString("hex");
        const user = { id: randomBytes(16).toString("hex"), username, displayName, salt, hash, role: "user", status };
        db.addUser(user);
        db.audit(user.id, status === "pending" ? "account.registered.pending" : "account.registered");
        return json(res, 201, { user: publicUser(db.userById(user.id)), pendingApproval: status === "pending" });
      });
    }
    const user = db.userByName(username);
    const salt = user?.salt ?? "00000000000000000000000000000000";
    const candidate = await scrypt(password, salt, 64);
    const stored = Buffer.from(user?.hash ?? "00".repeat(64), "hex");
    if (!user || !timingSafeEqual(candidate, stored)) {
      if (user) db.audit(user.id, "login.failed", "warn");
      return json(res, 401, { error: "Invalid credentials" });
    }
    if (user.status === "pending") {
      db.audit(user.id, "login.blocked.pending", "warn");
      return json(res, 403, { error: "Your account is awaiting administrator approval" });
    }
    if (user.status === "disabled") {
      db.audit(user.id, "login.blocked.disabled", "warn");
      return json(res, 403, { error: "This account has been disabled by an administrator" });
    }
    if (input.adminOnly === true && user.role !== "admin") {
      db.audit(user.id, "login.admin_denied", "warn");
      return json(res, 403, { error: "This account does not have administrator access" });
    }
    const settings = db.getServerSettings();
    if (settings.maintenanceMode && user.role !== "admin") {
      return json(res, 503, { error: "Server is currently in maintenance mode. Administrators can still sign in." });
    }
    const mfa = db.mfaSecret(user.id);
    if (mfa?.enabled) {
      const totpCode = typeof input.totpCode === "string" ? input.totpCode.trim() : "";
      if (!totpCode) {
        return json(res, 401, { error: "Enter your 6-digit two-factor authentication code", code: "MFA_REQUIRED", mfaRequired: true });
      }
      if (!verifyTotpCode(mfa.secret, totpCode)) {
        db.audit(user.id, "login.mfa.failed", "warn");
        return json(res, 401, { error: "Invalid two-factor authentication code", code: "INVALID_MFA", mfaRequired: true });
      }
    }
    return serialized(async () => {
      if (db.userById(user.id)?.hash !== user.hash) return json(res, 401, { error: "Invalid credentials" });
      const token = randomBytes(32).toString("hex");
      const sessionMs = (settings.sessionTimeoutHours ?? 168) * 3600 * 1000;
      db.recordLogin(user.id);
      db.audit(user.id, input.adminOnly === true ? "login.admin.succeeded" : "login.succeeded");
      db.addSession(createHash("sha256").update(token).digest("hex"), user.id, Date.now() + sessionMs);
      return json(res, 200, { user: publicUser(db.userById(user.id)) }, { "Set-Cookie": setCookie(token, Math.floor(sessionMs / 1000), config.secure) });
    });
  }
  if (await serveStatic(req, res, config.staticDir)) return;
  return json(res, 404, { error: "Not found" });
}
const tlsOptions = config.tls ? { key: await readFile(config.key), cert: await readFile(config.cert), minVersion: "TLSv1.2" } : null;
const homeAddress=process.env.LOCAT_HOME_HTTPS;
let homeConfig;
if(homeAddress){
 if(host!=='127.0.0.1'||config.secure||!/^192\.168\.\d{1,3}\.\d{1,3}$/.test(homeAddress))throw Error('Invalid private HTTPS listener');
 homeConfig=serverConfig({LOCAT_HOST:homeAddress,LOCAT_PORT:'18443',LOCAT_PUBLIC_ORIGIN:'https://'+homeAddress+':18443',LOCAT_TLS_KEY:process.env.LOCAT_HOME_KEY,LOCAT_TLS_CERT:process.env.LOCAT_HOME_CERT,LOCAT_STATIC_DIR:config.staticDir});
}
let lanHttpsConfig, lanHttpsServer, lanHttpsRealtime;
let interfaces = {};
if (config.lanMode) { try { interfaces = networkInterfaces(); } catch { /* Android may restrict network enumeration. */ } }
const lanIps = Object.values(interfaces).flat().filter(a => a && a.family === 'IPv4' && !a.internal).map(a => a.address);
const lanTls = (!homeConfig && config.lanMode && !config.secure) ? await readLanTlsPair(dirname(resolve(process.env.LOCAT_DATABASE_FILE ?? "./server/data/locat.sqlite")), lanIps).catch(() => null) : null;
if (lanTls) {
  config.lanHttpsPort = 18443;
  lanHttpsConfig = { ...config, port: 18443, secure: true, tls: true, origin: undefined, lanMode: true };
}
const listener = (req, res) => {
  const activeConfig = req.socket.encrypted ? (homeConfig ?? lanHttpsConfig ?? config) : config;
  Promise.resolve(handle(req, res, activeConfig)).catch(error => {
    if (!res.headersSent) json(res, error.status ?? 500, { error: error.status ? error.message : "Internal server error" }, error.retryAfter ? { "Retry-After": String(error.retryAfter) } : {});
    else res.end();
    if (!error.status) console.error(error);
  });
};
const server = (tlsOptions ? createHttpsServer(tlsOptions, listener) : createHttpServer(listener)).listen(port, host, () => {
  if(process.env.LOCAT_EMBEDDED_PHONE==='1'&&host==='127.0.0.1'){
    // Private parent pipe only. Never emit the host ticket in a log or URL query.
    const ready=()=>process.stdout.write('LOCAT_READY '+(db.issueHostTicket()??'signed-in')+'\n');
    if(homeServer&&!homeServer.listening)homeServer.once('listening',ready);
    else ready();
    process.stdin.on('end',()=>process.kill(process.pid,'SIGTERM'));
    process.stdin.resume();
    let cpu=process.cpuUsage(),previous=Date.now();
    setInterval(()=>{
      const now=Date.now();
      for(const [id,session] of phoneSessions)if(now-session.time>90000||!db.sessionUser(id,now))phoneSessions.delete(id);
      process.stdout.write('LOCAT_COUNT '+phoneSessions.size+'\n');
      const sample=process.cpuUsage(),devices={};
      for(const {os} of phoneSessions.values())devices[os]=(devices[os]||0)+1;
      const usage=Math.round((sample.user+sample.system-cpu.user-cpu.system)/Math.max(1,now-previous)/10);
      cpu=sample;previous=now;
      process.stdout.write('LOCAT_STATS '+JSON.stringify({devices,seconds:Math.floor(process.uptime()),cpu:usage,ram:Math.round(process.memoryUsage.rss()/1048576)})+'\n');
    },5000).unref();
  }else console.log("Locat development API listening on " + host + ":" + port);
});

const realtime = attachRealtime(server,{deviceSources,requestOrigin:req=>requestOrigin(req,config),sessionUser});

let homeServer,homeRealtime;
if(homeConfig){
 homeServer=createHttpsServer({key:await readFile(homeConfig.key),cert:await readFile(homeConfig.cert),minVersion:'TLSv1.2'},listener);
 const prefix=homeAddress.slice(0,homeAddress.lastIndexOf('.')+1);
 homeServer.prependListener('connection',socket=>{if(!socket.remoteAddress?.startsWith(prefix))socket.destroy();});
 homeRealtime=attachRealtime(homeServer,{deviceSources,requestOrigin:req=>requestOrigin(req,homeConfig),sessionUser});
 homeServer.listen(homeConfig.port,homeAddress);
} else if (lanTls && lanHttpsConfig) {
 lanHttpsServer = createHttpsServer({ pfx: lanTls.pfx, passphrase: lanTls.passphrase, minVersion: 'TLSv1.2' }, listener);
 lanHttpsServer.prependListener('connection', socket => {
   const peer = socket.remoteAddress?.replace(/^::ffff:/, '');
   if (!isPrivateLanHost(peer)) socket.destroy();
 });
 lanHttpsServer.on('error', () => {});
 lanHttpsRealtime = attachRealtime(lanHttpsServer, { deviceSources, requestOrigin: req => requestOrigin(req, lanHttpsConfig), sessionUser });
 lanHttpsServer.listen(18443, host, () => console.log("Locat LAN HTTPS listener on " + host + ":18443"));
}
matrixCleanup?.start();
let shuttingDown=false;
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => {
  if(shuttingDown)return;shuttingDown=true;mediaWatcher.stop();lanDiscovery.stop();const stopping=Promise.allSettled([matrixCleanup?.stop()??Promise.resolve(),cinemaHls.shutdown()]);
  homeRealtime?.close();homeServer?.close();lanHttpsRealtime?.close();lanHttpsServer?.close();clearInterval(deliveryTimer);localMatrix?.close();deviceSources.close();realtime.close();
  server.close(() => {void stopping.finally(()=>{db.close();process.exit(0);});});
  server.closeIdleConnections();
});
