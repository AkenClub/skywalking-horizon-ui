/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { computed, onMounted, onUnmounted, shallowRef, watch, type Ref } from 'vue';
import { useAuthStore } from '@/state/auth';

const MAX_RECENT_KEYWORDS = 20;

interface SearchKeyword {
  keyword: string;
  pinned: boolean;
}

function readHistory(key: string): SearchKeyword[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(stored)
      ? stored.filter((item): item is SearchKeyword =>
        typeof item?.keyword === 'string' && typeof item.pinned === 'boolean')
      : [];
  } catch {
    return [];
  }
}

export function useLogSearchHistory(layerKey: Ref<string>, enabled: Ref<boolean>) {
  const auth = useAuthStore();
  const storageKey = computed(() => {
    const username = auth.user?.username;
    return enabled.value && username
      ? `horizon:log-search-history:${encodeURIComponent(username)}:${encodeURIComponent(layerKey.value)}`
      : null;
  });
  const entries = shallowRef<SearchKeyword[]>([]);
  watch(storageKey, (key) => {
    entries.value = key ? readHistory(key) : [];
  }, { immediate: true, flush: 'sync' });

  function syncHistory(event: StorageEvent): void {
    const key = storageKey.value;
    if (key && (event.key === key || event.key === null)) entries.value = readHistory(key);
  }
  onMounted(() => window.addEventListener('storage', syncHistory));
  onUnmounted(() => window.removeEventListener('storage', syncHistory));

  const history = computed(() => [
    ...entries.value.filter(({ pinned }) => pinned),
    ...entries.value.filter(({ pinned }) => !pinned),
  ]);

  function save(key: string, next: SearchKeyword[]): void {
    let remaining = MAX_RECENT_KEYWORDS;
    entries.value = next.filter(({ pinned }) => pinned || remaining-- > 0);
    try {
      localStorage.setItem(key, JSON.stringify(entries.value));
    } catch {
      // History stays available on this page when storage is unavailable.
    }
  }

  function record(keywords: readonly string[]): void {
    const key = storageKey.value;
    if (!key || keywords.length === 0) return;
    const searched = new Set(keywords);
    const pinned = new Set(entries.value.filter((entry) => entry.pinned).map((entry) => entry.keyword));
    save(key, [
      ...Array.from(searched, (keyword) => ({ keyword, pinned: pinned.has(keyword) })),
      ...entries.value.filter(({ keyword }) => !searched.has(keyword)),
    ]);
  }

  function togglePin(keyword: string): void {
    const key = storageKey.value;
    if (!key) return;
    save(key, entries.value.map((entry) =>
      entry.keyword === keyword ? { ...entry, pinned: !entry.pinned } : entry,
    ));
  }

  function remove(keyword: string): void {
    const key = storageKey.value;
    if (!key) return;
    save(key, entries.value.filter((entry) => entry.keyword !== keyword));
  }

  function clearUnpinned(): void {
    const key = storageKey.value;
    if (!key) return;
    save(key, entries.value.filter(({ pinned }) => pinned));
  }

  return { history, record, togglePin, remove, clearUnpinned };
}
