<script setup lang="ts">
import WordsTitle from '~/components/admin/WordsTitle.vue';

const route = useRoute();
</script>

<template>
  <WordsTitle :media="String(route.params.media)" />
</template>
