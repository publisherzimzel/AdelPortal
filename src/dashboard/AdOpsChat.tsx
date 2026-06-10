import React, { useState, useRef, useEffect } from 'react';

interface CopilotStep {
  title: string;
  detail: string;
  whereInAdelion?: string;
}

interface CopilotResponse {
  summary: string;
  steps: CopilotStep[];
  priority: 'high' | 'medium' | 'low';
  relatedTabs: string[];
  source: 'playbook' | 'claude';
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  response?: CopilotResponse;
  loading?: boolean;
  error?: string;
}

const PRIORITY_COLORS = {
  high: 'text-red-400 border-red-900/50 bg-red-950/30',
  medium: 'text-amber-400 border-amber-900/50 bg-amber-950/30',
  low: 'text-emerald-400 border-emerald-900/50 bg-emerald-950/30',
};

function AssistantBubble({ response }: { response: CopilotResponse }) {
  return (
    <div className="space-y-3">
      <div className={`text-xs font-medium px-2 py-1 rounded border inline-block ${PRIORITY_COLORS[response.priority]}`}>
        {response.priority.toUpperCase()} priority
      </div>
      <p className="text-sm text-gray-200">{response.summary}</p>
      <ol className="space-y-3">
        {response.steps.map((step, i) => (
          <li key={i} className="text-sm">
            <p className="font-medium text-adelion-300">
              {i + 1}. {step.title}
            </p>
            <p className="text-gray-400 mt-0.5 text-xs leading-relaxed">{step.detail}</p>
            {step.whereInAdelion && (
              <p className="text-[11px] text-gray-500 mt-1">
                <span className="text-gray-600">In Adelion: </span>
                {step.whereInAdelion}
              </p>
            )}
          </li>
        ))}
      </ol>
      {response.relatedTabs.length > 0 && (
        <p className="text-[10px] text-gray-600">
          Related dashboard tabs: {response.relatedTabs.join(', ')}
        </p>
      )}
    </div>
  );
}

export default function AdOpsChat() {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: '',
      response: {
        summary: 'Paste any line from your analysis — Immediate Actions, Revenue Opportunities, DSP insights — and I will give you step-by-step instructions for Adelion.',
        steps: [
          {
            title: 'Try pasting something like',
            detail: '"Fix SSP data collection to capture bid requests, bid responses, and auction metrics"',
          },
          {
            title: 'Or from Immediate Actions',
            detail: '"RTB EP Adscholar_IA_Banner — 273M requests, 0.00% bid rate. Throttle or fix demand routing."',
          },
        ],
        priority: 'low',
        relatedTabs: ['overview'],
        source: 'playbook',
      },
    },
  ]);
  const [sending, setSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, open]);

  const send = async (text?: string) => {
    const msg = (text ?? input).trim();
    if (!msg || sending) return;

    const userId = `u-${Date.now()}`;
    const assistantId = `a-${Date.now()}`;

    setMessages((prev) => [
      ...prev,
      { id: userId, role: 'user', text: msg },
      { id: assistantId, role: 'assistant', text: '', loading: true },
    ]);
    setInput('');
    setSending(true);

    try {
      const res = await fetch('/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: msg }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Request failed');

      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? { ...m, loading: false, response: data as CopilotResponse }
            : m
        )
      );
    } catch (e) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? { ...m, loading: false, error: e instanceof Error ? e.message : 'Failed to get response' }
            : m
        )
      );
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = e.clipboardData.getData('text').trim();
    if (pasted.length > 40 && pasted.includes('\n') === false) {
      e.preventDefault();
      setInput(pasted);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  };

  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="fixed bottom-5 right-5 z-50 flex items-center gap-2 px-4 py-3 bg-adelion-600 hover:bg-adelion-500 text-white rounded-full shadow-lg shadow-adelion-900/40 text-sm font-medium transition-transform hover:scale-105"
        >
          <span className="text-lg">💬</span>
          Aden
        </button>
      )}

      {open && (
        <div className="fixed bottom-5 right-5 z-50 w-[400px] max-w-[calc(100vw-2rem)] h-[560px] max-h-[calc(100vh-2rem)] flex flex-col bg-gray-950 border border-gray-800 rounded-2xl shadow-2xl overflow-hidden">
          <header className="flex items-center justify-between px-4 py-3 border-b border-gray-800 bg-gray-900/90">
            <div>
              <h2 className="text-sm font-semibold text-gray-100">Aden</h2>
              <p className="text-[10px] text-gray-500">Your AdOps assistant · paste analysis → get Adelion steps</p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-gray-500 hover:text-gray-300 p-1 text-lg leading-none"
              aria-label="Close"
            >
              ×
            </button>
          </header>

          <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[92%] rounded-xl px-3 py-2 ${
                    m.role === 'user'
                      ? 'bg-adelion-600/20 border border-adelion-800/50 text-gray-200'
                      : 'bg-gray-900 border border-gray-800 text-gray-300'
                  }`}
                >
                  {m.role === 'user' && (
                    <p className="text-sm whitespace-pre-wrap">{m.text}</p>
                  )}
                  {m.role === 'assistant' && m.loading && (
                    <div className="flex items-center gap-2 text-sm text-gray-500">
                      <div className="w-4 h-4 border-2 border-adelion-500 border-t-transparent rounded-full animate-spin" />
                      Building steps...
                    </div>
                  )}
                  {m.role === 'assistant' && m.error && (
                    <p className="text-sm text-red-400">{m.error}</p>
                  )}
                  {m.role === 'assistant' && m.response && !m.loading && (
                    <AssistantBubble response={m.response} />
                  )}
                </div>
              </div>
            ))}
            <div ref={bottomRef} />
          </div>

          <footer className="border-t border-gray-800 p-3 bg-gray-900/80">
            <div className="flex gap-2">
              <textarea
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onPaste={handlePaste}
                onKeyDown={handleKeyDown}
                placeholder="Paste analysis text here..."
                rows={2}
                className="flex-1 resize-none bg-gray-950 border border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-200 placeholder:text-gray-600 focus:outline-none focus:border-adelion-600"
              />
              <button
                type="button"
                onClick={() => send()}
                disabled={!input.trim() || sending}
                className="self-end px-3 py-2 bg-adelion-600 hover:bg-adelion-500 disabled:opacity-40 disabled:cursor-not-allowed rounded-lg text-sm font-medium"
              >
                →
              </button>
            </div>
            <p className="text-[10px] text-gray-600 mt-1.5">Enter to send · Shift+Enter for new line</p>
          </footer>
        </div>
      )}
    </>
  );
}
