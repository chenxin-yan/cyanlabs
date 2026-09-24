<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { browser } from "$app/env";
  import { createQuery, createMutation, useHydrate, useQueryClient } from "@tanstack/svelte-query";
  import { counterOptions, setCounter } from "../lib/counter.ts";
  import type { PageData } from "./$types";

  let { data }: { data: PageData } = $props();
  const client = useQueryClient();
  // Hydrate the initial SSR payload before Query's eager subscription.
  useHydrate(untrack(() => data.dehydrated));
  const counter = createQuery(() => ({ ...counterOptions(data.apiUrl), enabled: browser }));
  const mutation = createMutation(() => ({
    mutationFn: (value: number) => setCounter(data.apiUrl, value),
    retry: false,
    onSuccess: () => client.invalidateQueries({ queryKey: counterOptions(data.apiUrl).queryKey }),
  }));
  let count = $state(0);
  let hydrated = $state(false);
  let echoed = $state<number | null>(null);
  onMount(() => {
    hydrated = true;
  });

  async function send() {
    const response = await fetch("/echo", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ value: 42 }),
    });
    if (!response.ok) throw new Error("Echo request failed");
    echoed = (await response.json()).value;
  }
</script>

<h1>Kit 3 on Bun</h1>
<p data-testid="owner">{data.owner}</p>
<p data-testid="hydrated">{String(hydrated)}</p>
<p data-testid="api-owner">{counter.data?.owner}</p>
<p data-testid="api-value">{counter.data?.value}</p>
<p data-testid="mutation-status">{mutation.status}</p>
<button onclick={() => mutation.mutate(42)} disabled={mutation.isPending}>Set API 42</button>
{#if counter.error || mutation.error}<p role="alert">
    {String(counter.error ?? mutation.error)}
  </p>{/if}
<button onclick={() => count++}>Count {count}</button>
<button onclick={send}>Send JSON</button>
<p data-testid="echoed">{echoed ?? "not sent"}</p>
<a href="/other">Other page</a>
