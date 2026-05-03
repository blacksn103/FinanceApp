'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { Copy, Loader2, Trash2, Key, ChevronLeft } from 'lucide-react';

interface ApiKeyRow {
  id: string;
  name: string;
  key_prefix: string;
  last_used_at: string | null;
  created_at: string;
}

const MCP_HOST = typeof window !== 'undefined' ? window.location.origin : 'https://finance.alexpihq.com';

export default function ApiKeysPage() {
  const { toast } = useToast();
  const [keys, setKeys] = useState<ApiKeyRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [newKeyName, setNewKeyName] = useState('');
  const [revealedKey, setRevealedKey] = useState<{ key: string; name: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/api-keys');
      if (res.ok) {
        const data = await res.json();
        setKeys(data.keys || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleCreate = async () => {
    const name = newKeyName.trim();
    if (!name) return;
    setCreating(true);
    try {
      const res = await fetch('/api/api-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        toast({ title: 'Error', description: err.error || 'Failed to create key', variant: 'destructive' });
        return;
      }
      const data = await res.json();
      setRevealedKey({ key: data.key, name });
      setNewKeyName('');
      load();
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (id: string, name: string) => {
    if (!confirm(`Revoke key "${name}"? This cannot be undone.`)) return;
    const res = await fetch(`/api/api-keys/${id}`, { method: 'DELETE' });
    if (res.ok) {
      toast({ title: 'Revoked', description: `Key "${name}" revoked.` });
      load();
    } else {
      toast({ title: 'Error', description: 'Failed to revoke key', variant: 'destructive' });
    }
  };

  const copy = async (text: string, label = 'Copied') => {
    try {
      await navigator.clipboard.writeText(text);
      toast({ title: label });
    } catch {
      toast({ title: 'Copy failed', variant: 'destructive' });
    }
  };

  const mcpSnippet = revealedKey
    ? `"financeapp": {
  "type": "http",
  "url": "${MCP_HOST}/mcp",
  "headers": { "x-api-key": "${revealedKey.key}" }
}`
    : '';

  return (
    <div className="container mx-auto py-6 space-y-6 max-w-4xl">
      <div className="flex items-center gap-2">
        <Link href="/settings" className="text-muted-foreground hover:text-foreground">
          <ChevronLeft className="h-5 w-5" />
        </Link>
        <h1 className="text-2xl font-bold">API Keys</h1>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Connect Claude via MCP</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p className="text-muted-foreground">
            Generate an API key to connect FinanceApp to Claude Code, Claude Desktop, or any MCP-compatible client.
            One key gives access to all budgets you can edit.
          </p>
          <p className="text-muted-foreground">
            After creating a key, add this snippet to your <code className="bg-muted px-1 rounded">~/.claude/.mcp.json</code> (or
            <code className="bg-muted px-1 rounded">.mcp.json</code> in your project root):
          </p>
          <pre className="bg-muted p-3 rounded text-xs overflow-auto">{`"financeapp": {
  "type": "http",
  "url": "${MCP_HOST}/mcp",
  "headers": { "x-api-key": "fa_..." }
}`}</pre>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Create a new key</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex gap-2">
            <Input
              placeholder="e.g. Claude Desktop on MacBook"
              value={newKeyName}
              onChange={(e) => setNewKeyName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') handleCreate(); }}
              maxLength={80}
              disabled={creating}
            />
            <Button onClick={handleCreate} disabled={creating || !newKeyName.trim()}>
              {creating && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
              Create
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Your keys</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex items-center gap-2 text-muted-foreground text-sm">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading…
            </div>
          ) : keys.length === 0 ? (
            <p className="text-muted-foreground text-sm">No API keys yet.</p>
          ) : (
            <div className="space-y-2">
              {keys.map((k) => (
                <div key={k.id} className="flex items-center justify-between p-3 border rounded-lg">
                  <div className="flex items-center gap-3">
                    <Key className="h-4 w-4 text-muted-foreground" />
                    <div>
                      <div className="font-medium">{k.name}</div>
                      <div className="text-xs text-muted-foreground font-mono">
                        {k.key_prefix}••••••••
                      </div>
                      <div className="text-xs text-muted-foreground">
                        Created {new Date(k.created_at).toLocaleDateString()} ·
                        {' '}{k.last_used_at ? `last used ${new Date(k.last_used_at).toLocaleDateString()}` : 'never used'}
                      </div>
                    </div>
                  </div>
                  <Button variant="ghost" size="icon" onClick={() => handleRevoke(k.id, k.name)}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!revealedKey} onOpenChange={(open) => { if (!open) setRevealedKey(null); }}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Your new API key</DialogTitle>
            <DialogDescription>
              Save this key now — you won&apos;t be able to see it again. Anyone with this key can read and modify
              transactions in budgets you have access to.
            </DialogDescription>
          </DialogHeader>
          {revealedKey && (
            <div className="space-y-4">
              <div>
                <label className="text-xs text-muted-foreground">Key</label>
                <div className="flex gap-2 mt-1">
                  <Input readOnly value={revealedKey.key} className="font-mono text-xs" />
                  <Button variant="outline" size="icon" onClick={() => copy(revealedKey.key, 'Key copied')}>
                    <Copy className="h-4 w-4" />
                  </Button>
                </div>
              </div>
              <div>
                <label className="text-xs text-muted-foreground">MCP config snippet</label>
                <pre className="bg-muted p-3 rounded text-xs overflow-auto mt-1">{mcpSnippet}</pre>
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-2"
                  onClick={() => copy(mcpSnippet, 'Snippet copied')}
                >
                  <Copy className="h-3 w-3 mr-2" /> Copy snippet
                </Button>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button onClick={() => setRevealedKey(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
