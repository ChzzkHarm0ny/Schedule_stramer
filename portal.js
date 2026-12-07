import {initializeApp} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import {getAuth, isSignInWithEmailLink, sendSignInLinkToEmail, signInWithEmailLink, signOut} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import {collection, doc, getDocFromServer, getDocsFromServer, getFirestore, runTransaction, serverTimestamp, setDoc} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import {firebaseConfig} from "./firebase-config.js";

const root = document.getElementById("portal");
const $ = (id) => document.getElementById(id);
const home = new URL(location.pathname, location.origin);
const target = new URL(location.href).searchParams.get("editor");
const normalize = (input) => input.trim().toLowerCase();
const emailKey = `schedule-sign-in:${location.pathname}`;
const editorUrl = (uid) => `${home.href}?editor=${encodeURIComponent(uid)}`;
const cleanUrl = target ? editorUrl(target) : home.href;

function view(id, text) {
  for (const section of root.querySelectorAll("[data-view]")) section.hidden = section.id !== id;
  $("portal-message").textContent = text || "";
}

function dateText(value) {
  return value?.toDate ? value.toDate().toLocaleString("ko-KR") : "—";
}

function cell(row,text) {
  const element = row.insertCell();
  element.textContent = text;
  return element;
}

function button(text,callback) {
  const element = document.createElement("button");
  element.type = "button";
  element.className = "btn";
  element.textContent = text;
  element.addEventListener("click", async () => {
    element.disabled = true;
    try {await callback();}
    catch {$("portal-message").textContent = "요청을 저장하지 못했습니다. 다시 시도해 주세요.";}
    finally {element.disabled = false;}
  });
  return element;
}

function saveMessage(error) {
  const text = {
    "auth/invalid-action-code":"링크가 만료되었거나 이미 사용되었습니다. 새 로그인 링크를 요청해 주세요.",
    "auth/too-many-requests":"이메일 발송 한도에 도달했습니다. 잠시 후 다시 시도해 주세요.",
    "auth/unauthorized-domain":"Firebase에 이 사이트 주소를 허용 도메인으로 추가해 주세요."
  };
  $("portal-message").textContent = text[error.code] || "로그인 요청을 완료하지 못했습니다. 이메일과 Firebase 설정을 확인해 주세요.";
}

function settingsOf(raw) {
  if (typeof raw !== "string") return null;
  try {
    const value = JSON.parse(raw);
    const {start,subtitle,events,overrides,background,pattern,accent,patternMode,zoom,offsetX,offsetY,resolution} = value;
    const date = (d) => {
      if (typeof d !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
      const parsed = new Date(d + "T12:00:00Z");
      return Number.isFinite(+parsed) && parsed.toISOString().slice(0,10) === d;
    };
    if (!date(start) || start < "1900-01-01" || start > "9999-12-25" || typeof subtitle !== "string" || subtitle.length > 70) return null;
    if (!Array.isArray(events) || events.length !== 7 || events.some((event) => typeof event !== "string" || event.length > 100)) return null;
    if (!Array.isArray(overrides) || overrides.length !== 7 || overrides.some((d) => d !== "" && !date(d))) return null;
    if (![background,pattern,accent].every((v) => typeof v === "string" && /^#[a-f0-9]{6}$/i.test(v))) return null;
    if (!["diamond","plain"].includes(patternMode) || ![1,2].includes(resolution)) return null;
    if (![[zoom,35,300],[offsetX,-320,320],[offsetY,-400,400]].every(([v,min,max]) => Number.isInteger(v) && v >= min && v <= max)) return null;
    return {start,subtitle,events,overrides,background,pattern,accent,patternMode,zoom,offsetX,offsetY,resolution};
  } catch {return null;}
}

export async function openPortal() {
  if (!firebaseConfig.projectId || !firebaseConfig.apiKey || !firebaseConfig.authDomain || !firebaseConfig.appId) {
    view("portal-loading","먼저 firebase-config.js에 Firebase 웹 앱 설정을 입력해 주세요.");
    return null;
  }

  const app = initializeApp(firebaseConfig);
  const auth = getAuth(app);
  const db = getFirestore(app);
  const portal = doc(db,"schedulePortals","weekly-v1");
  const invite = (email) => doc(portal,"invites",email);
  const editorRef = (uid) => doc(portal,"editors",uid);
  const live = (uid) => doc(editorRef(uid),"content","current");

  $("logout").addEventListener("click",async () => {
    try { await signOut(auth); location.replace(home.href); }
    catch {view("portal-loading","로그아웃하지 못했습니다. 다시 시도해 주세요.");}
  });

  async function signInForm() {
    const fromLink = isSignInWithEmailLink(auth,location.href);
    if (fromLink) {
      $("send-login").textContent = "이메일 확인";
      view("portal-login","로그인 링크를 요청할 때 사용한 이메일을 입력하세요.");
      let remembered;
      try {remembered = localStorage.getItem(emailKey);} catch {}
      if (remembered) {
        try {
          await signInWithEmailLink(auth,remembered,location.href);
          try {localStorage.removeItem(emailKey);} catch {}
          location.replace(cleanUrl);
          return;
        } catch (error) {saveMessage(error);}
      }
    } else view("portal-login");

    $("login-form").addEventListener("submit",async (event) => {
      event.preventDefault();
      const email = normalize($("login-email").value);
      $("send-login").disabled = true;
      try {
        if (fromLink) {
          await signInWithEmailLink(auth,email,location.href);
          try {localStorage.removeItem(emailKey);} catch {}
          location.replace(cleanUrl);
        } else {
          await sendSignInLinkToEmail(auth,email,{url:cleanUrl,handleCodeInApp:true});
          try {localStorage.setItem(emailKey,email);} catch {}
          $("portal-message").textContent = "이메일로 보낸 로그인 링크를 열어 주세요.";
        }
      } catch (error) {saveMessage(error);}
      finally {$("send-login").disabled = false;}
    });
  }

  async function adminPanel(uid, ownEmail) {
    $("own-editor").href = editorUrl(uid);
    view("portal-admin");
    async function refresh() {
      const [allowList,editors] = await Promise.all([
        getDocsFromServer(collection(portal,"invites")),
        getDocsFromServer(collection(portal,"editors"))
      ]);
      const byEmail = new Map(editors.docs.map((entry) => [entry.data().email,entry]));
      const body = $("people");
      body.replaceChildren();
      for (const entry of allowList.docs) {
        const email = entry.id;
        if (email === ownEmail) continue;
        const enabled = entry.data().enabled;
        const obj = byEmail.get(email);
        const row = body.insertRow();
        cell(row,email);
        cell(row,enabled ? (obj ? "이용 중" : "발급 대기") : "중지");
        const href = cell(row,"—");
        if (obj) {
          const a = document.createElement("a");
          a.href = editorUrl(obj.id);
          a.textContent = "편집기 열기";
          href.replaceChildren(a,button("주소 복사",async () => {
            await navigator.clipboard.writeText(a.href);
            $("portal-message").textContent = "개인 주소를 복사했습니다.";
          }));
        }
        cell(row,dateText(obj?.data().updatedAt));
        cell(row,"").append(button(enabled ? "중지" : "허용",async () => {
          await setDoc(invite(email),{enabled:!enabled});
          await refresh();
        }));
      }
    }
    $("invite-form").addEventListener("submit",async (event) => {
      event.preventDefault();
      const email = normalize($("invite-email").value);
      if (email === ownEmail) {
        $("portal-message").textContent = "본인 일정은 내 편집기에서 작성할 수 있습니다.";
        return;
      }
      if (email.includes("/")) return;
      $("invite-submit").disabled = true;
      try {
        await setDoc(invite(email),{enabled:true});
        $("invite-email").value = "";
        $("portal-message").textContent = "이메일을 등록했습니다. 공용 주소를 전달하세요.";
        await refresh();
      } catch {$("portal-message").textContent = "이메일을 등록하지 못했습니다.";}
      finally {$("invite-submit").disabled = false;}
    });
    await refresh();
  }

  try {
    await auth.authStateReady();
    if (isSignInWithEmailLink(auth,location.href) || !auth.currentUser) {
      await signInForm();
      return null;
    }
    const {uid,email,emailVerified} = auth.currentUser;
    $("logout").hidden = false;
    if (!emailVerified || !email) {view("portal-loading","이메일 확인을 완료해 주세요.");return null;}
    const admin = (await getDocFromServer(doc(portal,"admins",uid))).exists();
    if (admin && !target) {await adminPanel(uid,normalize(email));return null;}

    const id = target || uid;
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(id) || (!admin && id !== uid)) {
      view("portal-loading","현재 계정에 배정된 편집기 주소를 열어 주세요.");
      return null;
    }
    if (!admin) {
      const permission = await getDocFromServer(invite(normalize(email)));
      if (!permission.data()?.enabled) {
        view("portal-loading","관리자에게 이 이메일의 사용 승인을 요청해 주세요.");
        return null;
      }
    }

    const record = await getDocFromServer(editorRef(id));
    const readOnly = admin && id !== uid;
    if (!record.exists()) {
      if (readOnly) {view("portal-loading","등록된 편집기를 찾지 못했습니다.");return null;}
      view("portal-start");
      $("start-editor").addEventListener("click",async () => {
        $("start-editor").disabled = true;
        try {
          await runTransaction(db,async (tx) => {
            const ref = editorRef(id);
            if (!(await tx.get(ref)).exists()) tx.set(ref,{email:normalize(email),createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
          });
          location.assign(editorUrl(id));
        } catch {
          $("portal-message").textContent = "편집기를 만들지 못했습니다. 접속 권한을 확인해 주세요.";
          $("start-editor").disabled = false;
        }
      });
      return null;
    }
    if (!admin && !target) {location.replace(editorUrl(id));return null;}

    const data = (await getDocFromServer(live(id))).data() || {};
    root.hidden = true;
    $("workspace").hidden = false;
    return {
      admin,
      readOnly,
      revision:data.revision || 0,
      settings:settingsOf(data.settings),
      photo:typeof data.photo === "string" && /^data:image\/(webp|jpeg|png);base64,/.test(data.photo) ? data.photo : "",
      savedAt:data.savedAt ? dateText(data.savedAt) : "",
      async save({revision,settings,photo}) {
        if (readOnly) throw new Error("다른 사용자의 편집기는 열람만 할 수 있습니다.");
        return runTransaction(db,async (tx) => {
          const ref = live(id);
          const before = (await tx.get(ref)).data();
          if ((before?.revision || 0) !== revision) {
            throw Object.assign(new Error("다른 탭이나 기기에서 저장했습니다. 최신 내용을 열려면 새로고침하세요."),{code:"editor-conflict"});
          }
          tx.set(ref,{revision:revision+1,settings:JSON.stringify(settings),photo:photo ?? before?.photo ?? "",savedAt:serverTimestamp()});
          tx.update(editorRef(id),{updatedAt:serverTimestamp()});
          return revision+1;
        });
      }
    };
  } catch {
    view("portal-loading","페이지를 불러오지 못했습니다. Firebase 설정, 접근 권한과 인터넷 연결을 확인해 주세요.");
    return null;
  }
}
