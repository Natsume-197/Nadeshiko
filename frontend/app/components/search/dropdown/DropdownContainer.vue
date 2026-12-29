<template>
    <div ref="rootRef" data-testid="dropdown" :class="rootClass" v-on="hoverListeners">
        <slot :is-open="isOpen" :toggle="toggle" :close="close" :dropdown-id="resolvedDropdownId"></slot>
        <!-- Mount only open menus: hidden menus previously made up 46% of the served word-page DOM. No
             aria-controls requires closed content; Transition supports v-if.
             -->
        <Teleport to="body" :disabled="!teleport">
            <Transition name="nd-menu-veil">
                <!-- A press on it is a press outside the menu, which closes it. -->
                <div v-if="isOpen && isSheet" class="nd-menu-veil" aria-hidden="true" />
            </Transition>
            <Transition :name="isSheet ? 'nd-menu-sheet' : 'nd-dropdown'">
                <!-- biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: closes the menu after a child item is picked -->
                <div
                    v-if="isOpen"
                    ref="menuRef"
                    data-testid="dropdown-menu"
                    :class="['nd-menu', isSheet ? 'nd-menu-sheet' : dropdownContainerClass]"
                    :style="isSheet ? undefined : resolvedMenuStyle"
                    :aria-labelledby="resolvedDropdownId"
                    @click="onMenuClick"
                >
                    <slot name="content"></slot>
                </div>
            </Transition>
        </Teleport>
    </div>
</template>

<script setup lang="ts">
import { computed, inject, nextTick, provide, useId, type StyleValue } from 'vue';
import {
  DROPDOWN_INJECTION_KEY,
  NESTED_IN_TOKEN_TOOLTIP_KEY,
  type DropdownContext,
} from '~/composables/useDropdownState';
import { DROPDOWN_MARGIN, placeDropdownMenu, type DropdownAlign } from '~/utils/dropdownPlacement';
import { usePhone } from '~/composables/usePhone';

const props = withDefaults(
  defineProps<{
    dropdownId?: string;
    openOnHover?: boolean;
    dropdownContainerClass?: string;
    /** Root element classes. The default is a shrink-to-trigger inline box; pass
     *  e.g. a full-width bordered box to make the whole control the trigger and
     *  anchor the menu (`inset-x-0`) to it rather than to a corner of it. */
    rootClass?: string;
    /** Render the menu on `body` so sticky/overflow ancestors cannot clip it. */
    teleport?: boolean;
    /** Horizontal edge of the trigger the teleported menu lines up with. */
    teleportAlign?: DropdownAlign;
    menuStyle?: StyleValue;
    /** On a phone it rises from the bottom of the screen. It has to be a teleported one. */
    sheet?: boolean;
  }>(),
  {
    dropdownId: 'nd-dropdown',
    dropdownContainerClass: 'absolute top-full z-50 min-w-60 mt-1',
    rootClass: 'relative inline-flex',
    teleport: false,
    teleportAlign: 'start',
    menuStyle: undefined,
  },
);

const dropdownUid = useId();
const resolvedDropdownId = computed(
  () => `${(props.dropdownId || 'nd-dropdown').trim() || 'nd-dropdown'}-${dropdownUid}`,
);

const rootRef = ref<HTMLElement | null>(null);
const menuRef = ref<HTMLElement | null>(null);
const { openDropdownId, openDropdown, closeDropdown } = useDropdownState();
const nestedInTokenTooltip = inject(NESTED_IN_TOKEN_TOOLTIP_KEY, false);
const route = useRoute();

const isOpen = computed(() => openDropdownId.value === resolvedDropdownId.value);
const isPhone = usePhone();
const isSheet = computed(() => props.sheet && isPhone.value);

const placedStyle = ref<Record<string, string>>({});
const resolvedMenuStyle = computed<StyleValue | undefined>(() => {
  if (!props.teleport) return props.menuStyle;
  return { ...placedStyle.value, ...(isRecord(props.menuStyle) ? props.menuStyle : {}) };
});

const isRecord = (value: StyleValue | undefined): value is Record<string, string> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const putMenuAt = ({ top, left }: { top: number; left: number }) => {
  // Cap width after positioning: shrink-to-fit can otherwise grow at the new location and undo the viewport
  // clamp.
  placedStyle.value = {
    position: 'fixed',
    top: `${top}px`,
    left: `${left}px`,
    maxWidth: `${Math.max(0, window.innerWidth - left - DROPDOWN_MARGIN)}px`,
    // Above every modal, because teleporting takes the menu out of the one it
    // was opened from. Inside a dialog the class's `z-50` used to sit in that
    // dialog's own stacking context and simply worked; against `body` it lands
    // under the `z-60`-`z-80` a modal draws at, and the menu opens
    // invisibly behind it -- which is what the context view showed. Below the
    // skip link at 100, which has to stay reachable over anything.
    zIndex: '90',
  };
};

const placeMenu = (menuSize: { width: number; height: number }) => {
  const trigger = rootRef.value?.getBoundingClientRect();
  if (!trigger) return;
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  putMenuAt(placeDropdownMenu(trigger, menuSize, viewport, props.teleportAlign));
};

const close = () => closeDropdown(resolvedDropdownId.value);
const focusTrigger = () => rootRef.value?.querySelector<HTMLElement>('button')?.focus();
// A click pins a hover preview. Allow crossing the gap between the trigger and panel.
let preview = false;
let leaveTimer: ReturnType<typeof setTimeout> | undefined;
const hoverListeners = computed(() => props.openOnHover ? {
  pointerenter(event: PointerEvent) {
    clearTimeout(leaveTimer);
    if (event.pointerType !== 'mouse' || isOpen.value) return;
    preview = true;
    openDropdown(resolvedDropdownId.value);
  },
  pointerleave(event: PointerEvent) {
    if (event.pointerType !== 'mouse') return;
    leaveTimer = setTimeout(() => {
      if (preview && !menuRef.value?.contains(document.activeElement)) close();
    }, 180);
  },
  focusout(event: FocusEvent) {
    if (!rootRef.value?.contains(event.relatedTarget as Node | null)) close();
  },
} : {});

const toggle = () => {
  if (isOpen.value && preview) {
    preview = false;
    return;
  }
  preview = false;
  if (isOpen.value) {
    close();
    return;
  }
  openDropdown(resolvedDropdownId.value, { preserveTokenTooltip: nestedInTokenTooltip });
};

/**
 * A link to the route already on screen is an interaction with the open menu,
 * not navigation away from it. Keep the dropdown active in that case; links to
 * another page still dismiss, as do action buttons (including every ellipsis
 * menu item).
 */
const isCurrentPageLink = (link: HTMLAnchorElement): boolean => {
  const href = link.getAttribute('href');
  if (!href) return false;

  try {
    const current = new URL(route.fullPath, 'https://nadeshiko.invalid');
    const destination = new URL(href, current);
    return (
      destination.origin === current.origin &&
      destination.pathname === current.pathname &&
      destination.search === current.search
    );
  } catch {
    return false;
  }
};

// Links that navigate and action buttons dismiss the menu unless their control
// explicitly opts into a multi-step interaction with [data-nd-keep-open].
const dismisses = (event: MouseEvent): boolean => {
  const target = event.target as HTMLElement | null;
  const control = target?.closest('a, button');
  if (!control || target?.closest('[data-nd-keep-open]')) return false;
  return !(control instanceof HTMLAnchorElement && isCurrentPageLink(control));
};

const onMenuClick = (event: MouseEvent) => {
  if (dismisses(event)) close();
};

/** The item is about to go: without this the keyboard would start again from the top of the page. It goes before what the
 * item does, because a window that it opens gives the focus back to whatever had it. */
const beforeMenuClick = (event: MouseEvent) => {
  const menu = menuRef.value;
  if (!menu?.contains(event.target as Node | null) || !menu.contains(document.activeElement)) return;
  if (dismisses(event)) focusTrigger();
};

/** Use the snapshotted composedPath: Vue may replace an item before this document listener runs, making
 * contains incorrectly report an inside click as outside. Keep contains as the synthetic-event fallback.
 */
const onDocumentClick = (event: MouseEvent) => {
  const root = rootRef.value;
  const menu = menuRef.value;
  const path = event.composedPath();

  if (path.length > 0) {
    if ((root && path.includes(root)) || (menu && path.includes(menu))) return;
  } else {
    const target = event.target as Node | null;
    if (target && (root?.contains(target) || menu?.contains(target))) return;
  }

  close();
};

/** Where an arrow, Home or End leads from here: the chosen item first, then up and down the list. */
const nextItem = (key: string): HTMLElement | undefined => {
  const items = [...(menuRef.value?.querySelectorAll<HTMLElement>('.nd-menu-item:not(:disabled)') ?? [])];
  const at = items.indexOf(document.activeElement as HTMLElement);
  if (key === 'Home') return items[0];
  if (key === 'End') return items.at(-1);
  if (at < 0) return items.find((item) => item.classList.contains('is-selected')) ?? items.at(key === 'ArrowUp' ? -1 : 0);
  return items[Math.min(items.length - 1, Math.max(0, at + (key === 'ArrowUp' ? -1 : 1)))];
};

const onDocumentKeydown = (event: KeyboardEvent) => {
  const target = event.target instanceof HTMLElement ? event.target : null;
  const inMenu = Boolean(target && menuRef.value?.contains(target));
  if (event.key === 'Escape') {
    if (inMenu) focusTrigger();
    close();
    return;
  }
  // A teleported menu is at the end of the page: Tab goes on from its trigger instead.
  if (event.key === 'Tab' && inMenu && props.teleport) {
    focusTrigger();
    close();
    return;
  }
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  if (!inMenu && !(target && rootRef.value?.contains(target))) return;
  if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
  const item = nextItem(event.key);
  if (!item) return;
  event.preventDefault();
  item.focus();
};

/** Page scrolling invalidates viewport placement for teleported menus. Ignore scrolling within the menu itself. */
const onWindowScroll = (event: Event) => {
  if (!props.teleport) return;
  const target = event.target;
  if (target instanceof Node && menuRef.value?.contains(target)) return;
  close();
};

watch(isOpen, async (open) => {
  if (!import.meta.client) return;
  if (open) {
    document.addEventListener('click', beforeMenuClick, true);
    document.addEventListener('click', onDocumentClick);
    document.addEventListener('keydown', onDocumentKeydown);
    if (props.teleport && !isSheet.value) {
      window.addEventListener('scroll', onWindowScroll, true);
      // Measured where its longest item has the whole width of the screen, and put in its place before it is painted.
      putMenuAt({ top: 0, left: DROPDOWN_MARGIN });
      await nextTick();
      const box = menuRef.value?.getBoundingClientRect();
      if (box) placeMenu({ width: box.width, height: box.height });
    }
  } else {
    document.removeEventListener('click', beforeMenuClick, true);
    document.removeEventListener('click', onDocumentClick);
    document.removeEventListener('keydown', onDocumentKeydown);
    window.removeEventListener('scroll', onWindowScroll, true);
  }
});

onBeforeUnmount(() => {
  clearTimeout(leaveTimer);
  if (!import.meta.client) return;
  document.removeEventListener('click', beforeMenuClick, true);
  document.removeEventListener('click', onDocumentClick);
  document.removeEventListener('keydown', onDocumentKeydown);
  window.removeEventListener('scroll', onWindowScroll, true);
  close();
});

watch(() => route.fullPath, close);

provide('ndDropdownResolvedId', resolvedDropdownId);
provide<DropdownContext>(DROPDOWN_INJECTION_KEY, {
  id: resolvedDropdownId,
  isOpen,
  toggle,
  close,
});
</script>
