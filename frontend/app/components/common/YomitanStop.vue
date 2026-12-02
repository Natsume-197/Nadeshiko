<!--
  An end-of-text marker for Yomitan, placed right after Japanese text that sits inside a `yomitan-ignore`
  region. Yomitan reads past the hovered word to build its lookup; with everything after the sentence at
  font-size 0 it finds nothing until the end of the document, and a match that also takes the trailing
  punctuation selected the whole page. Yomitan reads this newline and the invisible separator after it as
  text, so the range stops here. It takes no space, cannot be selected or copied, and is hidden from
  screen readers.
-->
<template>
  <span class="yomitan-stop" aria-hidden="true">{{ '\n⁣' }}</span>
</template>

<style scoped>
.yomitan-stop {
  position: absolute;
  width: 0;
  height: 0;
  overflow: hidden;
  white-space: pre;
  user-select: none;
}
</style>
