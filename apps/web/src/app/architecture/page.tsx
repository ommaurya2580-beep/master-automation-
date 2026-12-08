"use client";

import React, { useState } from "react";
import {
  Activity,
  Cpu,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { useApp } from "@/components/providers/app-provider";
import {
  Panel,
  SectionHeader,
  StatusBadge,
  ToggleSwitch,
} from "@/components/ui/primitives";
import { GATEWAY_ENDPOINTS, getPublicGatewayBase } from "@/lib/api-client";

const SLM_MODELS = [
  {
    id: "qwen2.5-coder:7b",
    label: "Qwen 2.5 Coder (7B · Ollama)",
    note: "Best for LeetCode, JS, React AST fixes",
  },
  {
    id: "llama3.2:3b",
    label: "Llama 3.2 (3B · Ollama)",
    note: "Fastest for cold mails & screening Q&A",
  },
  {
    id: "phi3:mini",
    label: "Phi-3 Mini (3.8B · Ollama)",
    note: "Low-RAM local inference fallback",
  },
];

export default function ArchitectureVaultPage() {
  const {
    services,
    pingServices,
    credentials,
    toggleCredential,
    connectGitHubOAuth,
    connectGmailOAuth,
    slmPrimaryModel,
    setSlmPrimaryModel,
    slmFallbackEnabled,
    setSlmFallbackEnabled,
    session,
    rotateSessionToken,
  } = useApp();

  const [editingCredId, setEditingCredId] = useState<string | null>(null);
  const [tokenInput, setTokenInput] = useState("");
  const gatewayDisplay =
    getPublicGatewayBase() ||
    (typeof window !== "undefined" ? window.location.host : "localhost:8000");

  return (
    <div className="space-y-6">
      <SectionHeader
        title="API Gateway, SLM & Credential Vault"
        subtitle="Microservice topology, HS256 JWT inspection, local SLM routing, and AES-256 token storage."
        actions={
          <button
            onClick={pingServices}
            className="inline-flex items-center gap-1.5 rounded-md bg-ink px-3 py-1.5 text-[12px] font-medium text-canvas hover:opacity-90"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Probe Health Mesh
          </button>
        }
      />

      {/* Top Grid: JWT & SLM Router */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* JWT Inspector */}
        <Panel className="p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-line pb-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-500" />
              <h2 className="text-[14px] font-semibold text-ink">
                JWT & API Gateway Guard
              </h2>
            </div>
            <button
              onClick={() => void rotateSessionToken()}
              className="rounded-md border border-line bg-canvas px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-subtle"
            >
              Rotate JWT
            </button>
          </div>
          <div className="rounded-md border border-line bg-canvas p-3 font-mono text-[11px] text-muted break-all">
            {session?.jwtTokenPreview}
          </div>
          <div className="grid grid-cols-2 gap-2 text-[12px]">
            <div className="rounded border border-line bg-subtle/50 px-3 py-2">
              <div className="text-[11px] text-muted">Gateway Base</div>
              <div className="truncate font-mono text-ink">{gatewayDisplay}</div>
            </div>
            <div className="rounded border border-line bg-subtle/50 px-3 py-2">
              <div className="text-[11px] text-muted">Token TTL</div>
              <div className="font-mono text-ink">{session?.expiresIn}</div>
            </div>
          </div>
          <div className="pt-1">
            <div className="text-[11px] font-medium uppercase tracking-wider text-muted">
              Registered Gateway Routes
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {Object.values(GATEWAY_ENDPOINTS).map((ep) => (
                <span
                  key={ep}
                  className="rounded border border-line bg-canvas px-2 py-0.5 font-mono text-[10px] text-muted"
                >
                  {ep}
                </span>
              ))}
            </div>
          </div>
        </Panel>

        {/* SLM Router */}
        <Panel className="p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-line pb-3">
            <div className="flex items-center gap-2">
              <Cpu className="h-4 w-4 text-muted" />
              <h2 className="text-[14px] font-semibold text-ink">
                SLM & LLM Model Router
              </h2>
            </div>
            <StatusBadge label="Ollama Ready" tone="success" />
          </div>
          <div className="space-y-2">
            {SLM_MODELS.map((m) => {
              const active = slmPrimaryModel === m.id;
              return (
                <button
                  key={m.id}
                  onClick={() => setSlmPrimaryModel(m.id)}
                  className={`flex w-full items-center justify-between rounded-md border px-3 py-2.5 text-left transition-colors ${
                    active
                      ? "border-ink bg-subtle"
                      : "border-line bg-canvas hover:bg-subtle/50"
                  }`}
                >
                  <div>
                    <div className="font-mono text-[12px] font-medium text-ink">
                      {m.label}
                    </div>
                    <div className="text-[11px] text-muted">{m.note}</div>
                  </div>
                  <StatusBadge
                    label={active ? "Primary" : "Standby"}
                    tone={active ? "success" : "neutral"}
                  />
                </button>
              );
            })}
          </div>
          <div className="flex items-center justify-between rounded-md border border-line bg-canvas px-3 py-2.5">
            <div>
              <div className="text-[12px] font-medium text-ink">
                Cloud LLM Fallback (Gemini / Groq)
              </div>
              <div className="text-[11px] text-muted">
                Route complex resume tailoring if local SLM is offline
              </div>
            </div>
            <ToggleSwitch
              checked={slmFallbackEnabled}
              onChange={() => setSlmFallbackEnabled(!slmFallbackEnabled)}
              label="Toggle cloud fallback"
            />
          </div>
        </Panel>
      </div>

      {/* Microservices Mesh Table */}
      <Panel className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-muted" />
            <h2 className="text-[14px] font-semibold text-ink">
              Microservices Health Matrix (Phase 2–6 Build Targets)
            </h2>
          </div>
          <span className="font-mono text-[11px] text-muted">Docker Compose Mesh</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[12px]">
            <thead className="border-b border-line bg-subtle/60 text-[11px] uppercase tracking-wider text-muted">
              <tr>
                <th className="px-4 py-2.5 font-medium">Service</th>
                <th className="px-4 py-2.5 font-medium">Runtime</th>
                <th className="px-4 py-2.5 font-medium">Port</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium text-right">Latency</th>
                <th className="px-4 py-2.5 font-medium text-right">Queue</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {services.map((svc) => (
                <tr key={svc.id} className="hover:bg-subtle/40">
                  <td className="px-4 py-2.5 font-mono font-medium text-ink">
                    {svc.name}
                  </td>
                  <td className="px-4 py-2.5 text-muted">{svc.runtime}</td>
                  <td className="px-4 py-2.5 font-mono tabular-nums text-muted">
                    :{svc.port}
                  </td>
                  <td className="px-4 py-2.5">
                    <StatusBadge
                      label={svc.status}
                      tone={
                        svc.status === "healthy"
                          ? "success"
                          : svc.status === "degraded"
                            ? "warning"
                            : "danger"
                      }
                    />
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-ink">
                    {svc.latencyMs}ms
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-muted">
                    {svc.queueDepth}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      {/* Encrypted Credential Vault */}
      <Panel className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-muted" />
            <h2 className="text-[14px] font-semibold text-ink">
              Encrypted Token Vault (AES-256-GCM)
            </h2>
          </div>
          <span className="font-mono text-[11px] text-muted">
            Scoped OAuth & PAT Connections
          </span>
        </div>
        <div className="divide-y divide-line">
          {credentials.map((cred) => (
            <div
              key={cred.id}
              className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <KeyRound className="h-3.5 w-3.5 text-muted" />
                  <span className="text-[13px] font-semibold text-ink">
                    {cred.provider}
                  </span>
                  <StatusBadge
                    label={cred.connected ? "Connected" : "Disconnected"}
                    tone={cred.connected ? "success" : "neutral"}
                  />
                </div>
                <div className="mt-1 font-mono text-[11px] text-muted">
                  {cred.label} · {cred.maskedValue} · {cred.lastVerified}
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {cred.scopes.map((sc) => (
                    <span
                      key={sc}
                      className="rounded border border-line bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-muted"
                    >
                      {sc}
                    </span>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {cred.id === "cred-gh" && (
                  <button
                    onClick={connectGitHubOAuth}
                    className="rounded-md bg-ink px-2.5 py-1 text-[12px] font-medium text-canvas hover:opacity-90"
                  >
                    Connect GitHub OAuth
                  </button>
                )}
                {cred.id === "cred-gmail" && (
                  <button
                    onClick={connectGmailOAuth}
                    className="rounded-md bg-ink px-2.5 py-1 text-[12px] font-medium text-canvas hover:opacity-90"
                  >
                    Connect Gmail OAuth
                  </button>
                )}
                {editingCredId === cred.id ? (
                  <form
                    className="flex items-center gap-1.5"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (tokenInput.trim()) {
                        toggleCredential(cred.id, tokenInput.trim());
                        setTokenInput("");
                        setEditingCredId(null);
                      }
                    }}
                  >
                    <input
                      value={tokenInput}
                      onChange={(e) => setTokenInput(e.target.value)}
                      placeholder="Paste token..."
                      className="w-40 rounded border border-line bg-canvas px-2 py-1 font-mono text-[11px] text-ink outline-none focus:border-ink"
                    />
                    <button
                      type="submit"
                      className="rounded bg-ink px-2.5 py-1 text-[11px] font-medium text-canvas"
                    >
                      Save
                    </button>
                  </form>
                ) : (
                  <button
                    onClick={() => {
                      setEditingCredId(cred.id);
                      setTokenInput("");
                    }}
                    className="rounded-md border border-line bg-canvas px-2.5 py-1 text-[12px] font-medium text-ink hover:bg-subtle"
                  >
                    Update Key
                  </button>
                )}
                <button
                  onClick={() => toggleCredential(cred.id)}
                  className="rounded-md border border-line bg-surface px-2.5 py-1 text-[12px] font-medium text-muted hover:text-ink"
                >
                  {cred.connected ? "Disconnect" : "Reconnect"}
                </button>
              </div>
            </div>
          ))}
        </div>
      </Panel>
    </div>
  );
}
