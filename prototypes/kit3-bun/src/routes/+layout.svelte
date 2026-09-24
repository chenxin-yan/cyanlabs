<script lang="ts">
  import { QueryClient, QueryClientProvider } from "@tanstack/svelte-query";
  import type { LayoutProps } from "./$types";

  let { children }: LayoutProps = $props();
  const client = new QueryClient();
</script>

<QueryClientProvider {client}>{@render children()}</QueryClientProvider>
