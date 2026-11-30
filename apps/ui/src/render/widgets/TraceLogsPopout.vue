<!--
  Licensed to the Apache Software Foundation (ASF) under one or more
  contributor license agreements.  See the NOTICE file distributed with
  this work for additional information regarding copyright ownership.
  The ASF licenses this file to You under the Apache License, Version 2.0
  (the "License"); you may not use this file except in compliance with
  the License.  You may obtain a copy of the License at

      http://www.apache.org/licenses/LICENSE-2.0

  Unless required by applicable law or agreed to in writing, software
  distributed under the License is distributed on an "AS IS" BASIS,
  WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
  See the License for the specific language governing permissions and
  limitations under the License.
-->
<!--
  A trace's logs — or one native span's — in a box over the trace, opened by
  the trace detail's Logs button or a span's Related logs button. The panel is
  mounted only while the box is open, so a trace costs no log read until the
  operator asks for one.

  Props:
    open                — show the box.
    traceId             — the trace.
    segmentId / spanId  — narrow to one native span.
    otlpSpanId          — narrow to one OTLP or Zipkin span.
    startMs / endMs     — the trace's span range (epoch ms).
  Emits:
    close               — ×, Escape or the backdrop.
-->
<script setup lang="ts">
import { computed, ref, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import Modal from '@/components/primitives/Modal.vue';
import TraceLogsPanel from './TraceLogsPanel.vue';

const { t } = useI18n({ useScope: 'global' });

const props = defineProps<{
  open: boolean;
  traceId: string | null;
  segmentId?: string;
  spanId?: number;
  otlpSpanId?: string;
  altTraceId?: string;
  startMs: number | null;
  endMs: number | null;
  expandByDefault?: boolean;
}>();
const emit = defineEmits<{ (e: 'close'): void }>();
const panel = useTemplateRef<InstanceType<typeof TraceLogsPanel>>('panel');
const feign = computed(() => panel.value?.feign ?? null);
const compactFeignCopy = ref(true);

const title = computed(() =>
  (props.segmentId && props.spanId !== undefined) || props.otlpSpanId ? t('Span logs') : t('Trace logs'),
);
</script>

<template>
  <Modal :open="open" :title="title" width="min(1200px, 94vw)" @close="emit('close')">
    <template #before-title>
      <div v-if="feign" class="trl-feign" role="group" :aria-label="title">
        <button class="sw-btn small" type="button" :disabled="feign.count === 0" @click="panel?.goToFeignMatch(0)">
          {{ t('Find {logger}', { logger: feign.logger }) }}
        </button>
        <div class="trl-feign-nav">
          <button class="sw-btn small" type="button" :aria-label="t('Previous match')" :title="t('Previous match')"
            :disabled="feign.index <= 0" @click="panel?.goToFeignMatch(feign.index - 1)">↑</button>
          <button class="sw-btn small" type="button" :aria-label="t('Next match')" :title="t('Next match')"
            :disabled="feign.index >= feign.count - 1" @click="panel?.goToFeignMatch(feign.index + 1)">↓</button>
        </div>
        <span v-if="feign.ready" class="trl-feign-status" role="status">
          {{ feign.index < 0 ? t('{n} matches on this page', { n: feign.count })
            : t('{position} of {n} matches on this page', { position: feign.index + 1, n: feign.count }) }}
        </span>
        <div class="trl-feign-actions">
          <label class="trl-feign-format">
            <input v-model="compactFeignCopy" type="checkbox" role="switch" />
            {{ t('Compact copy') }}
          </label>
          <button class="sw-btn small trl-feign-copy" type="button" :disabled="feign.count === 0" @click="panel?.copyFeignLogs()">
            {{ feign.copied ? t('Copied') : t('Copy matching logs') }}
          </button>
          <button class="sw-btn small trl-feign-download" type="button" :disabled="feign.count === 0" @click="panel?.downloadFeignLogs()">
            {{ t('Download matching logs') }}
          </button>
        </div>
        <div class="trl-page-actions">
          <button class="sw-btn small trl-copy-page" type="button" :disabled="!panel?.canExportPageLogs" @click="panel?.copyPageLogs()">
            {{ panel?.pageLogsCopied ? t('Copied') : t('Copy all logs on this page') }}
          </button>
          <button class="sw-btn small trl-download-page" type="button" :disabled="!panel?.canExportPageLogs" @click="panel?.downloadPageLogs()">
            {{ t('Download all logs on this page') }}
          </button>
        </div>
      </div>
    </template>
    <TraceLogsPanel
      v-if="open"
      ref="panel"
      class="trl-in-box"
      :trace-id="traceId"
      :segment-id="segmentId"
      :span-id="spanId"
      :otlp-span-id="otlpSpanId"
      :alt-trace-id="altTraceId"
      :start-ms="startMs"
      :end-ms="endMs"
      :expand-by-default="expandByDefault"
      :compact-feign-copy="compactFeignCopy"
    />
  </Modal>
</template>

<style scoped>
.trl-in-box { border: 1px solid var(--sw-line); border-radius: 4px; }
.trl-feign {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  padding: 8px 16px;
  background: var(--rr-bg3);
  border-bottom: 1px solid var(--rr-border);
}
.trl-feign-nav { display: inline-flex; gap: 4px; }
.trl-feign-status { color: var(--sw-fg-2); font-size: 11px; }
.trl-feign-actions, .trl-page-actions { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; }
.trl-feign-format { display: inline-flex; align-items: center; gap: 5px; font-size: 11px; cursor: pointer; }
.trl-feign-format input { margin: 0; accent-color: var(--sw-accent); }
.trl-page-actions { margin-left: auto; justify-content: flex-end; }
</style>
