<!--
  Hand-written: the input startedFrom of writeRepairGuide, which no person fills. It takes the guide's textMark and keeps the one before
  while the form asks whose text stays, so a text written over somebody else's is refused (S-30: the manifest doesn't say that yet).
-->
<script lang="ts">
  import { query, type Form } from '@clorat/tarol-svelte';
  import { requests } from './api.js';
  import type { RepairGuideDetails } from './api.js';
  import { guideShown } from './repair-guides.svelte.js';

  const { form }: { form: Form<Record<string, unknown>, unknown> } = $props();
  const guide = query<RepairGuideDetails>(() => requests.repairGuideDetails({ repairGuide: guideShown() }));
  $effect(() => {
    if (guide.value && !form.conflict('text')) form.values['startedFrom'] = guide.value.textMark;
  });
</script>
