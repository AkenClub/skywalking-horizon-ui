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

/**
 * A trace's logs re-read over cached rows — a reopened box, a flipped Cold pill
 * — show the reading state until the read lands, never the previous rows.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import type { LogRow, TraceLogsResponse } from '@skywalking-horizon-ui/api-client';
import { i18n } from '@/i18n';
import { copyText } from '@/utils/clipboard';
import LogDetailPopout from './LogDetailPopout.vue';
import TraceLogsPanel from './TraceLogsPanel.vue';
import TraceLogsPopout from './TraceLogsPopout.vue';
import { useLogOpenMode } from './useLogOpenMode';

vi.mock('@/utils/clipboard', () => ({ copyText: vi.fn(async () => true) }));

const row = (content: string): LogRow => ({
  serviceName: 'checkout', serviceId: 's', serviceInstanceName: null, serviceInstanceId: null,
  endpointName: null, endpointId: null, traceId: 't1', timestamp: 1_700_000_000_000,
  contentType: 'TEXT', content, tags: [],
});
const page = (content: string, over: Partial<TraceLogsResponse> = {}): TraceLogsResponse => ({
  generatedAt: 0, pageNum: 1, pageSize: 50, traceId: 't1', hasNext: false, logs: [row(content)], withheld: 0, windowClipped: false,
  startMs: 1, endMs: 2, reachable: true, ...over,
});
const answering = (body: TraceLogsResponse) => vi.fn(async () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }));
const mountPanel = () => mount(TraceLogsPanel, {
  props: { traceId: 't1', startMs: 1000, endMs: 2000 },
  global: { plugins: [i18n, [VueQueryPlugin, { queryClient: new QueryClient({ defaultOptions: { queries: { retry: false } } }) }]] },
});
const mountPopout = () => mount(TraceLogsPopout, {
  props: { open: true, traceId: 't1', startMs: 1000, endMs: 2000 },
  global: { plugins: [i18n, [VueQueryPlugin, { queryClient: new QueryClient({ defaultOptions: { queries: { retry: false } } }) }]] },
});

let wrapper: VueWrapper | null = null;
afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  useLogOpenMode().value = 'inline';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('TraceLogsPanel', () => {
  it('hides the cached rows while it re-reads them', async () => {
    let answer: (r: Response) => void = () => {};
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { answer = resolve; })));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    // A previous read, long since stale: mounting reads again.
    queryClient.setQueryData(['trace-logs', { traceId: 't1', startMs: 1000, endMs: 2000 }, 1], page('the previous read'), {
      updatedAt: 0,
    });

    wrapper = mount(TraceLogsPanel, {
      props: { traceId: 't1', startMs: 1000, endMs: 2000 },
      global: { plugins: [i18n, [VueQueryPlugin, { queryClient }]] },
    });
    await flushPromises();
    expect(wrapper.text()).toContain('Reading logs');
    expect(wrapper.text()).not.toContain('the previous read');

    answer(new Response(JSON.stringify(page('this read')), { status: 200, headers: { 'content-type': 'application/json' } }));
    await flushPromises();
    expect(wrapper.text()).toContain('this read');
    expect(wrapper.text()).not.toContain('Reading logs');
  });

  it('can expand the current page in Pop out mode and copy a raw payload without closing the row', async () => {
    const raw = '{"message":"first line"}';
    vi.stubGlobal('fetch', answering(page('x', { logs: [{ ...row(raw), contentType: 'JSON' }, row('second line')] })));
    wrapper = mountPanel();
    await flushPromises();
    await wrapper.get('.trl-mode button:last-child').trigger('click');

    const expand = wrapper.get('.trl-expand');
    expect(expand.text()).toBe('expand all');
    await expand.trigger('click');
    expect(wrapper.findAll('.lg-expand')).toHaveLength(2);
    expect(expand.text()).toBe('fold all');

    await wrapper.get('.lg-row').trigger('click');
    await wrapper.get('.lg-expand-body').trigger('click');
    expect(wrapper.getComponent(LogDetailPopout).props('row')).toBeNull();
    const copy = wrapper.get('.lg-copy');
    await copy.trigger('click');
    await flushPromises();
    expect(copyText).toHaveBeenCalledWith(raw);
    expect(copy.text()).toBe('Copied');
    expect(wrapper.findAll('.lg-expand')).toHaveLength(2);
    expect(wrapper.get('.trl-mode button:last-child').attributes('aria-pressed')).toBe('true');

    await expand.trigger('click');
    expect(wrapper.findAll('.lg-expand')).toHaveLength(0);
  });
});

it('locates Feign logs and copies either the full or compact version of the current page', async () => {
  const requestTime = '2026-01-02 03:04:05.123';
  const responseTime = '2026-01-02 03:04:06.456';
  const prefix = (logger: string) => ` |  INFO 123 | httpWorkerThread-18080-20 [TID:example] com.example.${logger}    | `;
  const banner = (kind: string) => `================ Feign ${kind} [ExampleClient#send(Input)] [ID: abc] ================`;
  const requestDetails = [
    'URL    : POST http://example.test/send', 'Headers: ', '  Content-Type: application/json',
    '  God-Portal-Signature: request-signature', 'Body   : ', '{"text":"example"}', '================',
  ].join('\n');
  const responseDetails = [
    'Status : 200 (cost: 100 ms)', 'Headers: ', '  god-portal-signature:\tresponse-signature',
    'Body   : ', banner('Request'), 'God-Portal-Signature: body text', '================',
  ].join('\r\n');
  const request = `${requestTime}${prefix('MrcDynamicFeignLogger')}\n${banner('Request')}\n${requestDetails}`;
  const response = `${responseTime}${prefix('DynamicFeignLogger')}\r\n${banner('Response')}\r\n${responseDetails}`;
  const tagged = { ...row('tagged logger message'), tags: [{ key: 'logger', value: 'com.example.DynamicFeignLogger' }] };
  const firstPage = page('', { logs: [row('unrelated'), row(request), row(response), tagged], hasNext: true });
  const laterPage = page('another unrelated log', { pageNum: 2 });
  vi.stubGlobal('fetch', vi.fn((input: string) => answering(input.includes('page=2') ? laterPage : firstPage)()));
  wrapper = mountPopout();
  await flushPromises();

  const toolbar = document.querySelector('.trl-feign')!;
  expect(toolbar.nextElementSibling?.classList.contains('modal__header')).toBe(true);
  const [find, prev, next] = toolbar.querySelectorAll<HTMLButtonElement>('button');
  const copy = toolbar.querySelector<HTMLButtonElement>('.trl-feign-copy')!;
  const copyPage = toolbar.querySelector<HTMLButtonElement>('.trl-copy-page')!;
  const status = () => toolbar.querySelector('[role="status"]')?.textContent;
  const format = toolbar.querySelector<HTMLInputElement>('input[role="switch"]')!;
  expect(status()).toContain('3 matches on this page');
  expect(format.checked).toBe(true);
  expect(prev.disabled).toBe(true);
  expect(toolbar.querySelector('[role="status"]')?.nextElementSibling).toBe(copy.parentElement);
  expect(toolbar.lastElementChild).toBe(copyPage.parentElement);

  const [firstRow, secondRow] = document.querySelectorAll('.trl .lg-row[data-log-index="1"], .trl .lg-row[data-log-index="2"]');
  const scrollFirst = vi.fn();
  const scrollSecond = vi.fn();
  Object.assign(firstRow, { scrollIntoView: scrollFirst });
  Object.assign(secondRow, { scrollIntoView: scrollSecond });
  find.click();
  await flushPromises();
  expect(scrollFirst).toHaveBeenCalledOnce();
  expect(firstRow.classList.contains('on')).toBe(true);
  expect(firstRow.nextElementSibling?.querySelector('.lg-expand-body')?.textContent).toBe(request);
  next.click();
  await flushPromises();
  expect(scrollSecond).toHaveBeenCalledOnce();
  expect(status()).toContain('2 of 3 matches on this page');
  prev.click();
  await flushPromises();
  expect(scrollFirst).toHaveBeenCalledTimes(2);

  copy.click();
  await flushPromises();
  expect(copyText).toHaveBeenLastCalledWith([
    `${requestTime}\n${requestDetails.replace('request-signature', 'xxx')}`,
    `${responseTime}\r\n${responseDetails.replace('response-signature', 'xxx')}`,
    tagged.content,
  ].join('\n\n'));
  expect(copy.textContent?.trim()).toBe('Copied');
  copyPage.click();
  await flushPromises();
  expect(copyText).toHaveBeenLastCalledWith(['unrelated', request, response, tagged.content].join('\n\n'));
  expect(copyPage.textContent?.trim()).toBe('Copied');
  format.click();
  await flushPromises();
  expect(copy.textContent?.trim()).toBe('Copy matching logs');
  copy.click();
  await flushPromises();
  expect(copyText).toHaveBeenLastCalledWith([request, response, tagged.content].join('\n\n'));
  expect(copy.textContent?.trim()).toBe('Copied');
  expect(firstRow.nextElementSibling?.querySelector('.lg-expand-body')?.textContent).toBe(request);

  document.querySelector<HTMLButtonElement>('.trl-pager-ctrls button:last-child')!.click();
  await flushPromises();
  expect(status()).toContain('0 matches on this page');
  expect([find, prev, next, copy].every((button) => button.disabled)).toBe(true);
  expect(copyPage.textContent?.trim()).toBe('Copy all logs on this page');
  expect(copyPage.disabled).toBe(false);
  copyPage.click();
  await flushPromises();
  expect(copyText).toHaveBeenLastCalledWith('another unrelated log');
});

it('downloads long raw logs for one row, current-page matches, and the whole current page', async () => {
  const raw = [
    'INFO com.example.DynamicFeignLogger | ',
    '================ Feign Response [ExampleClient] ================',
    'God-Portal-Signature: signature',
    'Body:', '原始内容😀'.repeat(20_000), '完整结尾', '',
  ].join('\r\n');
  const tagged = { ...row('tagged'), tags: [{ key: 'logger', value: 'DynamicFeignLogger' }] };
  const firstPage = page('', { logs: [row('unrelated'), row(raw), tagged], hasNext: true });
  const laterPage = page('later page', { pageNum: 2 });
  vi.stubGlobal('fetch', vi.fn((input: string) => answering(input.includes('page=2') ? laterPage : firstPage)()));
  const createObjectURL = vi.fn<(blob: Blob) => string>(() => 'blob:trace-logs-test');
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL: vi.fn() }));
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

  wrapper = mountPopout();
  await flushPromises();

  const getButton = (selector: string) => document.querySelector<HTMLButtonElement>(selector)!;
  async function expectDownload(button: HTMLButtonElement, filename: string, content: string): Promise<void> {
    expect(button.disabled).toBe(false);
    button.click();
    const link = click.mock.contexts.at(-1) as HTMLAnchorElement;
    expect(link.download).toBe(filename);
    const [blob] = createObjectURL.mock.lastCall!;
    const text = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(blob);
    });
    expect(text).toBe(content);
  }

  document.querySelector<HTMLElement>('.lg-row[data-log-index="1"]')!.click();
  await flushPromises();
  await expectDownload(getButton('.lg-download'), 'log-1700000000000.log', raw);
  expect(document.querySelector('.lg-expand')).not.toBeNull();

  expect(document.querySelector<HTMLInputElement>('.trl-feign-format input')!.checked).toBe(true);
  const downloadMatches = getButton('.trl-feign-download');
  const downloadPage = getButton('.trl-download-page');
  await expectDownload(downloadMatches, 'trace-logs-matching-page-1.log', [raw, tagged.content].join('\n\n'));
  await expectDownload(downloadPage, 'trace-logs-page-1.log', ['unrelated', raw, tagged.content].join('\n\n'));

  getButton('.trl-pager-ctrls button:last-child').click();
  await flushPromises();
  expect(downloadMatches.disabled).toBe(true);
  await expectDownload(downloadPage, 'trace-logs-page-2.log', 'later page');
  expect(click).toHaveBeenCalledTimes(4);
});

describe('TraceLogsPanel lines left out for access', () => {
  it('says a page of left-out lines is that, not a trace without logs', async () => {
    vi.stubGlobal('fetch', answering(page('x', { logs: [], withheld: 50, hasNext: true })));
    wrapper = mountPanel();
    await flushPromises();
    expect(wrapper.text()).toContain('Every line on this page comes from a service you may not read (50 left out).');
    expect(wrapper.text()).toContain('Later pages may hold lines you can read.');
    expect(wrapper.text()).not.toContain('No logs carry this trace id');
    expect(wrapper.find('button:not([disabled])').exists()).toBe(true);
  });

  it('shows the lines it may and says how many it left out', async () => {
    vi.stubGlobal('fetch', answering(page('readable line', { withheld: 3 })));
    wrapper = mountPanel();
    await flushPromises();
    expect(wrapper.text()).toContain('readable line');
    expect(wrapper.text()).toContain('3 lines on this page come from services you may not read and are left out.');
  });

  it('keeps the no-logs answer for a first and only page with nothing left out', async () => {
    vi.stubGlobal('fetch', answering(page('x', { logs: [] })));
    wrapper = mountPanel();
    await flushPromises();
    expect(wrapper.text()).toContain('No logs carry this trace id in the searched window.');
  });
});

describe('TraceLogsPanel searched window', () => {
  it('says when only the last week of a longer trace was searched', async () => {
    vi.stubGlobal('fetch', answering(page('line', { windowClipped: true })));
    wrapper = mountPanel();
    await flushPromises();
    expect(wrapper.text()).toContain('The trace runs longer than one read can search, so only its last week was searched.');
  });
});

describe('TraceLogsPanel paging by the id that answered', () => {
  it('reads later pages by the spelling the first page was found under, without asking for another', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      calls.push(String(input));
      return new Response(JSON.stringify(page('line', { traceId: '0000000000000000a1b2c3d4e5f60718', hasNext: true })), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    wrapper = mount(TraceLogsPanel, {
      props: { traceId: 'a1b2c3d4e5f60718', altTraceId: '0000000000000000a1b2c3d4e5f60718', startMs: 1000, endMs: 2000 },
      global: { plugins: [i18n, [VueQueryPlugin, { queryClient: new QueryClient({ defaultOptions: { queries: { retry: false } } }) }]] },
    });
    await flushPromises();
    expect(calls[0]).toContain('/api/trace/a1b2c3d4e5f60718/logs?');
    expect(calls[0]).toContain('altTraceId=0000000000000000a1b2c3d4e5f60718');
    await wrapper.get('.trl-expand').trigger('click');
    expect(wrapper.findAll('.lg-expand')).toHaveLength(1);
    await wrapper.findAll('button').find((b) => b.text() === 'Next')!.trigger('click');
    await flushPromises();
    expect(calls[1]).toContain('/api/trace/0000000000000000a1b2c3d4e5f60718/logs?');
    expect(calls[1]).not.toContain('altTraceId');
    expect(calls[1]).toContain('page=2');
    expect(wrapper.findAll('.lg-expand')).toHaveLength(0);
  });

  it('remembers that spelling when the box reopens on a cached first page', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      calls.push(String(input));
      return new Response(JSON.stringify(page('line', { traceId: '0000000000000000a1b2c3d4e5f60718', hasNext: true })), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const open = () => mount(TraceLogsPanel, {
      props: { traceId: 'a1b2c3d4e5f60718', altTraceId: '0000000000000000a1b2c3d4e5f60718', startMs: 1000, endMs: 2000 },
      global: { plugins: [i18n, [VueQueryPlugin, { queryClient }]] },
    });
    wrapper = open();
    await flushPromises();
    wrapper.unmount();
    wrapper = open();
    await flushPromises();
    expect(calls).toHaveLength(1);
    await wrapper.findAll('button').find((b) => b.text() === 'Next')!.trigger('click');
    await flushPromises();
    expect(calls[1]).toContain('/api/trace/0000000000000000a1b2c3d4e5f60718/logs?');
  });
});
