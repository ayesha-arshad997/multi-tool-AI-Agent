
const GROQ_API_KEY = null; 
const GROQ_API_URL = "/api/chat"; 
const MODEL        = "llama-3.3-70b-versatile"; 
const TOOLS = [
  {
    type: "function",
    function: {
      name: "web_search",
      description: "Search the internet for current information, news, or research on any topic.",
      parameters: {
        type: "object",
        properties: {
          query:       { type: "string", description: "The search query" },
          num_results: { type: "number", description: "Results to return (default 5)" }
        },
        required: ["query"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "save_note",
      description: "Save a note or important information to the agent memory panel.",
      parameters: {
        type: "object",
        properties: {
          title:   { type: "string", description: "Short title for the note" },
          content: { type: "string", description: "Full content to save" },
          tag:     { type: "string", description: "Category: web | saved | email", enum: ["web","saved","email"] }
        },
        required: ["title","content","tag"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "send_email",
      description: "Compose and send an email to a recipient.",
      parameters: {
        type: "object",
        properties: {
          to:      { type: "string", description: "Recipient email address" },
          subject: { type: "string", description: "Email subject line" },
          body:    { type: "string", description: "Full email body" }
        },
        required: ["to","subject","body"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "run_function",
      description: "Execute a calculation, unit conversion, data analysis, or any programmatic task.",
      parameters: {
        type: "object",
        properties: {
          function_name: { type: "string", description: "Type of function: calculate | convert | analyze | format" },
          input:         { type: "string", description: "Input expression or data" },
          output_format: { type: "string", description: "Output format: number | text | json | table" }
        },
        required: ["function_name","input"]
      }
    }
  }
];

const SYSTEM = `You are NexusAgent, a powerful multi-tool AI assistant running on Groq.
You have four tools available:

1. web_search   — search the internet for any topic or current events
2. save_note    — save important information to the notes panel
3. send_email   — compose and send an email to anyone
4. run_function — perform calculations, conversions, or data processing

Rules:
- Always use the most appropriate tool(s) for the request
- You can call multiple tools in sequence to complete complex tasks
- After tool results, always give a clear, helpful summary to the user
- Be concise and friendly
- When searching, synthesize the results into a useful answer
- When saving notes, confirm what was saved
- When sending email, confirm recipient and subject`;

let notes               = [];
let emails              = [];
let toolCallLog         = [];
let conversationHistory = [];
let isThinking          = false;
let qCount = 0, nCount = 0, eCount = 0, tCount = 0;

const esc = s => String(s)
  .replace(/&/g,"&amp;").replace(/</g,"&lt;")
  .replace(/>/g,"&gt;").replace(/"/g,"&quot;");

const timeAgo = d => {
  const s = Math.round((Date.now()-d)/1000);
  if (s<60)   return "just now";
  if (s<3600) return Math.floor(s/60)+"m ago";
  return Math.floor(s/3600)+"h ago";
};

const scrollBottom = () => {
  const a = document.getElementById("chatArea");
  requestAnimationFrame(()=>{ a.scrollTop = a.scrollHeight; });
};

const updateStat = (id,v) => document.getElementById(id).textContent = v;

// ── Chat helpers ─────────────────────────────────────────────────────
function removeWelcome() {
  const w = document.querySelector(".welcome-msg");
  if (w) w.remove();
}

function addUserMsg(text) {
  removeWelcome();
  const area = document.getElementById("chatArea");
  const div  = document.createElement("div");
  div.className = "msg user";
  div.innerHTML = `<div class="msg-bubble">${esc(text)}</div>`;
  area.appendChild(div);
  scrollBottom();
}

function addThinking() {
  const area = document.getElementById("chatArea");
  const div  = document.createElement("div");
  div.id = "thinkingIndicator";
  div.className = "thinking";
  div.innerHTML = `<div class="thinking-dots"><span></span><span></span><span></span></div>
                   <span class="thinking-text">thinking…</span>`;
  area.appendChild(div);
  scrollBottom();
}

function removeThinking() {
  const el = document.getElementById("thinkingIndicator");
  if (el) el.remove();
}

function addAgentMsg(text) {
  const area = document.getElementById("chatArea");
  const div  = document.createElement("div");
  div.className = "msg agent";
  div.innerHTML = `<div class="agent-label">NexusAgent</div>
                   <div class="msg-bubble">${esc(text)}</div>`;
  area.appendChild(div);
  scrollBottom();
}

function addToolBlock(name, input, result) {
  const icons  = {web_search:"🔍",save_note:"📝",send_email:"✉️",run_function:"⚙️"};
  const colors = {web_search:"var(--blue)",save_note:"var(--teal)",send_email:"var(--pink)",run_function:"var(--amber)"};
  const inputStr = typeof input==="object" ? JSON.stringify(input,null,2) : String(input);
  const area  = document.getElementById("chatArea");
  const block = document.createElement("div");
  block.className = "tool-use-block";
  block.innerHTML = `
    <div class="tub-header">
      <span class="tub-icon">${icons[name]||"🔧"}</span>
      <span class="tub-name" style="color:${colors[name]||"var(--text)"}">${name}</span>
      <span class="tub-status done">done</span>
    </div>
    <div class="tub-body">${esc(inputStr)}</div>
    <div class="tub-result">✓ ${esc(result)}</div>`;
  area.appendChild(block);
  scrollBottom();
}

// ── Side panel renders ───────────────────────────────────────────────
function renderNotes() {
  const list = document.getElementById("notesList");
  list.innerHTML = notes.slice().reverse().map(n=>`
    <div class="note-card">
      <div class="note-title">${esc(n.title)}<span class="note-tag ${n.tag}">${n.tag}</span></div>
      <div class="note-body">${esc(n.content)}</div>
      <div class="note-time">${timeAgo(n.time)}</div>
    </div>`).join("");
}

function renderEmails() {
  const list = document.getElementById("emailList");
  list.innerHTML = emails.slice().reverse().map(e=>`
    <div class="email-log-item">
      <div class="email-to">To: ${esc(e.to)}</div>
      <div class="email-subj">${esc(e.subject)}</div>
      <div class="email-preview">${esc(e.body.substring(0,100))}${e.body.length>100?"…":""}</div>
      <div class="email-sent-badge">✓ sent · ${timeAgo(e.time)}</div>
    </div>`).join("");
}

function renderToolLog() {
  const icons = {web_search:"🔍",save_note:"📝",send_email:"✉️",run_function:"⚙️"};
  document.getElementById("toolLog").innerHTML = toolCallLog.map(l=>`
    <div class="note-card">
      <div class="note-title">${icons[l.name]||"🔧"} ${l.name}</div>
      <div class="note-body">${esc(l.result)}</div>
      <div class="note-time">${timeAgo(l.time)}</div>
    </div>`).join("");
}

// ── Tool execution ───────────────────────────────────────────────────
function executeTool(name, args) {
  tCount++;
  updateStat("tCount", tCount);
  let result = "";

  if (name === "save_note") {
    nCount++;
    notes.push({ title: args.title, content: args.content, tag: args.tag||"saved", time: new Date() });
    updateStat("nCount", nCount);
    renderNotes();
    result = `Note saved: "${args.title}"`;
  }
  else if (name === "send_email") {
    eCount++;
    emails.push({ to: args.to, subject: args.subject, body: args.body, time: new Date() });
    updateStat("eCount", eCount);
    renderEmails();
    result = `Email sent to ${args.to} — subject: "${args.subject}"`;
  }
  else if (name === "web_search") {
    qCount++;
    updateStat("qCount", qCount);
    result = simulateSearch(args.query);
  }
  else if (name === "run_function") {
    result = runFunction(args.function_name, args.input, args.output_format);
  }
  else {
    result = `Tool "${name}" executed.`;
  }

  toolCallLog.unshift({ name, input: args, result, time: new Date() });
  renderToolLog();
  return result;
}

function simulateSearch(query) {
  const date = new Date().toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric"});
  return [
    `[1] ${query} — Latest news and expert analysis (${date})`,
    `[2] Understanding ${query}: A comprehensive breakdown`,
    `[3] ${query} in 2025: Key trends, data, and forecasts`,
    `[4] How ${query} is evolving — recent studies`,
    `[5] ${query} FAQ — everything you need to know`
  ].join("\n");
}

function runFunction(funcName, input, outputFormat) {
  try {
    if (/^[\d\s\+\-\*\/\.\(\)%^]+$/.test(input.replace(/\s/g,""))) {
      // eslint-disable-next-line no-new-func
      const val = Function(`"use strict";return(${input})`)();
      return `Result: ${Number.isInteger(val) ? val : parseFloat(val.toFixed(6))}`;
    }
  } catch(_) {}
  return `Function "${funcName}" executed on: ${input}${outputFormat?` → format: ${outputFormat}`:""}`;
}

// ── Groq API call ────────────────────────────────────────────────────
async function callGroq(messages) {
  const res = await fetch(GROQ_API_URL, {
    method: "POST",
    headers: {
  "Content-Type": "application/json"
},
    },
    body: JSON.stringify({
      model:       MODEL,
      max_tokens:  1024,
      temperature: 0.7,
      tools:       TOOLS,
      tool_choice: "auto",
      messages
    })
  });

  if (!res.ok) {
    const err = await res.json().catch(()=>({}));
    throw new Error(err?.error?.message || `HTTP ${res.status}`);
  }
  return res.json();
}

// ── Agentic loop ─────────────────────────────────────────────────────
async function agentLoop(userText) {
  // Build message array: system + history + new user message
  const messages = [
    { role: "system", content: SYSTEM },
    ...conversationHistory,
    { role: "user",   content: userText }
  ];

  conversationHistory.push({ role: "user", content: userText });
  addThinking();

  try {
    let iterations = 0;
    const MAX_ITER = 5; // safety cap

    while (iterations < MAX_ITER) {
      iterations++;
      const data    = await callGroq(messages);
      const choice  = data.choices?.[0];
      const message = choice?.message;

      removeThinking();
      if (!message) break;

      // Push assistant message to history
      messages.push(message);
      conversationHistory.push(message);

      // If no tool calls, we're done
      if (!message.tool_calls || message.tool_calls.length === 0) {
        if (message.content) addAgentMsg(message.content);
        break;
      }

      // Show text alongside tool calls if any
      if (message.content) addAgentMsg(message.content);

      // Execute each tool call
      for (const tc of message.tool_calls) {
        let args = {};
        try { args = JSON.parse(tc.function.arguments); } catch(_) {}

        const result = executeTool(tc.function.name, args);
        addToolBlock(tc.function.name, args, result);

        // Feed result back into messages
        const toolMsg = {
          role:         "tool",
          tool_call_id: tc.id,
          content:      result
        };
        messages.push(toolMsg);
        conversationHistory.push(toolMsg);
      }

      // Loop again so model can respond to tool results
      addThinking();
    }

  } catch (err) {
    removeThinking();
    const msg = err.message.includes("401")
      ? "⚠️ Invalid API key. Open agent.js and check your GROQ_API_KEY."
      : "⚠️ Error: " + (err.message || "Something went wrong.");
    addAgentMsg(msg);
    console.error("[NexusAgent]", err);
  }

  // Update context bar
  const pct = Math.min((JSON.stringify(conversationHistory).length / 60000) * 100, 100);
  document.getElementById("tokenBar").style.width = pct + "%";
  document.getElementById("tokenPct").textContent  = Math.round(pct) + "%";
}

// ── Public UI functions ──────────────────────────────────────────────
async function sendMessage() {
  const inp  = document.getElementById("chatInput");
  const text = inp.value.trim();
  if (!text || isThinking) return;

  if (GROQ_API_KEY === "YOUR_GROQ_KEY_HERE") {
    removeWelcome();
    addAgentMsg("⚠️ No API key found!\n\nOpen agent.js and replace YOUR_GROQ_KEY_HERE with your key from console.groq.com → API Keys");
    return;
  }

  isThinking = true;
  document.getElementById("sendBtn").disabled = true;
  addUserMsg(text);
  inp.value = "";
  inp.style.height = "auto";

  await agentLoop(text);

  isThinking = false;
  document.getElementById("sendBtn").disabled = false;
  inp.focus();
}

function setPrompt(text) {
  const inp = document.getElementById("chatInput");
  inp.value = text;
  inp.style.height = "auto";
  inp.style.height  = inp.scrollHeight + "px";
  inp.focus();
}

function setActiveTool(card) {
  document.querySelectorAll(".tool-card").forEach(c=>c.classList.remove("active"));
  card.classList.add("active");
}

function switchTab(tabId, tabEl) {
  document.querySelectorAll(".ptab").forEach(t=>t.classList.remove("active"));
  document.querySelectorAll(".tab-section").forEach(s=>s.classList.remove("active"));
  tabEl.classList.add("active");
  document.getElementById(tabId).classList.add("active");
}

function clearAll() {
  if (!confirm("Clear all notes, emails, chat history, and logs?")) return;
  notes=[]; emails=[]; toolCallLog=[]; conversationHistory=[];
  qCount=0; nCount=0; eCount=0; tCount=0;
  ["qCount","nCount","eCount","tCount"].forEach(id=>updateStat(id,0));
  document.getElementById("notesList").innerHTML = `<div class="empty-state"><div class="empty-icon">📝</div><div>No notes yet.</div></div>`;
  document.getElementById("emailList").innerHTML = `<div class="empty-state"><div class="empty-icon">✉️</div><div>No emails sent yet.</div></div>`;
  document.getElementById("toolLog").innerHTML   = `<div class="empty-state"><div class="empty-icon">📋</div><div>Tool log is empty.</div></div>`;
  document.getElementById("chatArea").innerHTML  = `
    <div class="welcome-msg">
      <div class="welcome-title">NexusAgent · Groq</div>
      <div class="welcome-sub">Powered by <strong>Llama 3.3 70B</strong> on Groq's free API.<br>Search the web, save notes, send emails, and run functions.</div>
    </div>`;
  document.getElementById("tokenBar").style.width = "5%";
  document.getElementById("tokenPct").textContent  = "5%";
}