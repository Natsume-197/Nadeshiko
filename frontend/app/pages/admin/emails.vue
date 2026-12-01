<script setup lang="ts">
import EmailsManager from '~/components/admin/EmailsManager.vue';

/** Email types moved to /admin/automatic and broadcasts to /admin/send; keep old tab links working. */
const route = useRoute();
const localePath = useLocalePath();
if (route.query.tab === 'types') {
  await navigateTo(localePath('/admin/automatic'), { redirectCode: 301, replace: true });
} else if (route.query.tab === 'broadcasts') {
  await navigateTo(localePath({ path: '/admin/send', query: { tab: 'email' } }), { redirectCode: 301, replace: true });
}
</script>

<template>
  <EmailsManager />
</template>
