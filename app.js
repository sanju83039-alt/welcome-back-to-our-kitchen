(() => {
  const cfg = window.NEXCHAT_CONFIG || {};
  const configured = cfg.SUPABASE_URL && !cfg.SUPABASE_URL.includes("PASTE_") &&
    cfg.SUPABASE_ANON_KEY && !cfg.SUPABASE_ANON_KEY.includes("PASTE_");
  const $ = (id) => document.getElementById(id);
  const authView=$("authView"), chatView=$("chatView"), authForm=$("authForm");
  let supabase=null, mode="login", pendingUsername="", currentUser=null, currentProfile=null, activePerson=null, realtime=null, searchTimer=null;

  function message(text, success=false){ $("authMessage").textContent=text; $("authMessage").className="notice"+(success?" success":""); }
  function cleanPhone(v){ return v.trim().replace(/[()\s-]/g,""); }
  function validUsername(v){ return /^[a-zA-Z0-9_]{3,24}$/.test(v); }
  function initials(name){ return (name||"?").trim().slice(0,1).toUpperCase(); }
  function escapeHtml(s){return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
  function showMode(next){
    mode=next; $("usernameField").classList.toggle("hidden",mode!=="register");
    $("otpField").classList.add("hidden"); $("authTitle").textContent=mode==="login"?"Sign in":"Create account";
    $("authEyebrow").textContent=mode==="login"?"WELCOME TO NEXCHAT":"YOUR SPACE STARTS HERE";
    $("authSubtitle").textContent=mode==="login"?"Enter your number and password to continue.":"Choose a username and register with your phone.";
    $("authSubmit").innerHTML=mode==="login"?'Sign in <span>→</span>':'Create account <span>→</span>';
    $("switchCopy").innerHTML=mode==="login"?'New to NexChat? <button id="switchMode" class="text-btn" type="button">Create an account</button>':'Already registered? <button id="switchMode" class="text-btn" type="button">Sign in</button>';
    $("switchMode").addEventListener("click",()=>{message("");showMode(mode==="login"?"register":"login");});
    $("password").autocomplete=mode==="login"?"current-password":"new-password"; message("");
  }
  function ensureConfig(){
    if(!configured){message("Setup needed: add your Supabase URL and anon key in js/config.js.");return false;}
    if(!window.supabase){message("Supabase library did not load. Check your internet connection.");return false;}
    if(!supabase) supabase=window.supabase.createClient(cfg.SUPABASE_URL,cfg.SUPABASE_ANON_KEY);
    return true;
  }
  async function saveProfile(user, username){
    const handle=(username||user.user_metadata?.username||"").toLowerCase();
    if(!validUsername(handle)) throw new Error("Your username is missing or invalid. Please register again with a valid username.");
    const display=(user.user_metadata?.display_name||handle).trim();
    const {error}=await supabase.from("profiles").upsert({id:user.id,username:handle,display_name:display},{onConflict:"id"});
    if(error) throw error;
  }
  async function openApp(user){
    currentUser=user;
    let {data:profile,error}=await supabase.from("profiles").select("id,username,display_name,created_at").eq("id",user.id).maybeSingle();
    if(error) throw error;
    if(!profile && user.user_metadata?.username){
      await saveProfile(user,user.user_metadata.username);
      ({data:profile,error}=await supabase.from("profiles").select("id,username,display_name,created_at").eq("id",user.id).single());
      if(error) throw error;
    }
    if(!profile) throw new Error("Profile not found. Please contact the site administrator.");
    currentProfile=profile;
    authView.classList.add("hidden"); chatView.classList.remove("hidden");
    $("myName").textContent=profile.display_name||profile.username;
    $("myHandle").textContent="@"+profile.username; $("myAvatar").textContent=initials(profile.display_name||profile.username);
    $("userSearch").value=""; $("peopleList").innerHTML='<div class="empty-hint">Search for a username to find people.</div>';
    showWelcome(); startRealtime();
  }
  function showWelcome(){activePerson=null;$("activeChat").classList.add("hidden");$("welcomePane").classList.remove("hidden");chatView.classList.remove("chat-open");}
  async function doAuth(e){
    e.preventDefault(); if(!ensureConfig())return;
    const phone=cleanPhone($("phone").value), password=$("password").value;
    if(!/^\+[1-9]\d{7,14}$/.test(phone)){message("Enter a valid phone number with country code, such as +919876543210.");return;}
    if(password.length<8){message("Use a password with at least 8 characters.");return;}
    const btn=$("authSubmit");btn.disabled=true;btn.textContent="Please wait…";
    try{
      if(mode==="register"){
        const username=$("username").value.trim().toLowerCase();
        if(!validUsername(username))throw new Error("Username must be 3–24 characters and use only letters, numbers or underscores.");
        pendingUsername=username;
        const {data,error}=await supabase.auth.signUp({phone,password,options:{data:{username,display_name:username}}});
        if(error)throw error;
        if(data.session && data.user){await saveProfile(data.user,username);await openApp(data.user);}
        else{
          $("otpField").classList.remove("hidden");
          message("A verification code was sent if phone confirmation is enabled. Enter the SMS code, then submit again.",true);
          mode="verify"; $("authTitle").textContent="Verify your number"; $("authSubtitle").textContent="Enter the SMS code sent to your phone.";
          btn.textContent="Verify number"; btn.disabled=false; return;
        }
      } else if(mode==="verify"){
        const token=$("otp").value.trim();
        if(!token)throw new Error("Enter the SMS verification code.");
        const {data,error}=await supabase.auth.verifyOtp({phone:cleanPhone($("phone").value),token,type:"sms"});
        if(error)throw error;
        await saveProfile(data.user,pendingUsername); await openApp(data.user);
      } else {
        const {data,error}=await supabase.auth.signInWithPassword({phone,password});
        if(error)throw error;
        await openApp(data.user);
      }
    }catch(err){message(err.message||"Something went wrong.");}
    finally{btn.disabled=false;if(mode!=="verify")btn.innerHTML=mode==="login"?'Sign in <span>→</span>':'Create account <span>→</span>';}
  }
  async function searchPeople(){
    const term=$("userSearch").value.trim().replace(/^@/,"").toLowerCase();
    if(!term){$("peopleList").innerHTML='<div class="empty-hint">Search for a username to find people.</div>';return;}
    const {data,error}=await supabase.from("profiles").select("id,username,display_name").ilike("username",term+"%").neq("id",currentUser.id).order("username").limit(30);
    if(error){$("peopleList").innerHTML='<div class="no-results">Could not search right now.</div>';return;}
    if(!data.length){$("peopleList").innerHTML='<div class="no-results">No users found. Try another username.</div>';return;}
    $("peopleList").innerHTML=data.map(p=>`<button class="person-row" data-id="${escapeHtml(p.id)}"><span class="avatar">${escapeHtml(initials(p.display_name||p.username))}</span><span class="person-info"><strong>${escapeHtml(p.display_name||p.username)}</strong><span>@${escapeHtml(p.username)}</span></span><span class="person-arrow">→</span></button>`).join("");
    $("peopleList").querySelectorAll(".person-row").forEach(b=>b.addEventListener("click",()=>{const p=data.find(x=>x.id===b.dataset.id);openChat(p);}));
  }
  async function openChat(person){
    activePerson=person;$("welcomePane").classList.add("hidden");$("activeChat").classList.remove("hidden");chatView.classList.add("chat-open");
    $("chatName").textContent=person.display_name||person.username;$("chatHandle").textContent="@"+person.username;$("chatAvatar").textContent=initials(person.display_name||person.username);
    await loadMessages();
  }
  async function loadMessages(){
    if(!activePerson)return;
    const {data,error}=await supabase.from("messages").select("id,sender_id,recipient_id,body,created_at").or(`and(sender_id.eq.${currentUser.id},recipient_id.eq.${activePerson.id}),and(sender_id.eq.${activePerson.id},recipient_id.eq.${currentUser.id})`).order("created_at",{ascending:true}).limit(300);
    if(error){$("messageList").innerHTML='<div class="chat-start">Unable to load messages.</div>';return;}
    const list=$("messageList");
    if(!data.length){list.innerHTML='<div class="chat-start">This is the beginning of your conversation.</div>';return;}
    list.innerHTML=data.map(m=>{const mine=m.sender_id===currentUser.id;const time=new Date(m.created_at).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"});return `<div class="bubble ${mine?"mine":"theirs"}">${escapeHtml(m.body)}<time>${time}</time></div>`;}).join("");
    list.scrollTop=list.scrollHeight;
  }
  async function sendMessage(e){
    e.preventDefault();const body=$("messageInput").value.trim();if(!body||!activePerson)return;
    $("messageInput").value="";
    const {error}=await supabase.from("messages").insert({sender_id:currentUser.id,recipient_id:activePerson.id,body});
    if(error){$("messageInput").value=body;alert("Message not sent: "+error.message);return;}
    await loadMessages();
  }
  function startRealtime(){
    if(realtime)supabase.removeChannel(realtime);
    realtime=supabase.channel("nexchat-messages-"+currentUser.id).on("postgres_changes",{event:"INSERT",schema:"public",table:"messages"},payload=>{
      const m=payload.new;if(activePerson&&(m.sender_id===activePerson.id||m.recipient_id===activePerson.id))loadMessages();
    }).subscribe();
  }
  async function logout(){
    if(supabase)await supabase.auth.signOut();
    if(realtime)supabase.removeChannel(realtime);
    currentUser=null;currentProfile=null;activePerson=null;chatView.classList.add("hidden");authView.classList.remove("hidden");showMode("login");
  }
  $("switchMode").addEventListener("click",()=>showMode("register"));
  authForm.addEventListener("submit",doAuth);
  $("userSearch").addEventListener("input",()=>{clearTimeout(searchTimer);searchTimer=setTimeout(searchPeople,250);});
  $("messageForm").addEventListener("submit",sendMessage);
  $("logoutBtn").addEventListener("click",logout);
  $("backBtn").addEventListener("click",showWelcome);
  showMode("login");
  if(configured && window.supabase){
    supabase=window.supabase.createClient(cfg.SUPABASE_URL,cfg.SUPABASE_ANON_KEY);
    supabase.auth.getSession().then(({data})=>{if(data.session)openApp(data.session.user).catch(e=>message(e.message));});
  }
})();