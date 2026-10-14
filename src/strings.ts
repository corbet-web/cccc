// Interface strings. English only for now; a translation library replaces this module without touching components.
// Components import `strings` and never carry literal copy of their own.
export const strings = {
  results: {
    heading: 'Devices',
    tableLabel: 'Capture devices',
    columns: {compare: 'Compare', device: 'Device', capture: 'Capture', passthrough: 'Passthrough', output: 'Output', price: 'Price', evidence: 'Evidence'},
    compareDevice: (name: string) => `Compare ${name}`,
    possibleMatch: 'Possible match',
    possibleMatchTitle: 'A selected specification is not established for this device',
    noCaptureMode: 'No structured capture mode recorded',
    moreModes: (count: number, matching: boolean) => `+${count} ${matching ? 'matching ' : ''}modes`,
    passthroughRate: (hz: number) => `4K ${hz} Hz`,
    passthroughNone: 'None documented',
    passthroughRateUnknown: '4K loop rate not established',
    passthroughUnknown: 'Passthrough not established',
    loopHdmi: 'HDMI loop',
    loopDisplayPort: 'DisplayPort loop',
    outputUnknown: 'Output codec not established',
    chipClaim: 'Chip claim',
    chipClaimTitle: 'Encoder documented for the chip or platform, not this product',
    pathLabels: {usb: 'Encoded over USB', ip: 'Encoded over IP', local: 'Records to storage', unspecified: 'Encoding path unclear'} as Record<string, string>,
    hdr: 'HDR',
    raw: 'Raw',
    chipset: 'Chipset',
    hdcpMixed: 'HDCP mixed',
    hdcpSuccess: 'HDCP success',
    hdcpBlocked: 'HDCP blocked',
    hdcpReport: 'HDCP report',
    positionLabel: (row: number, total: number) => `Row ${row} of ${total}`,
    /** Shown under the rows delivered with the page until the full catalogue is searchable. */
    preview: (shown: number, total: number) => `Showing the first ${shown} of ${total} devices.`,
    previewLoading: 'Loading the complete catalogue to search and filter…',
    previewNoScript: 'JavaScript is required to search, filter and compare. The complete data is in the Data menu (JSON, SQLite, CSV).',
    rowCount: (shown: number, total: number) => `${shown} of ${total} records`,
    possibleLeads: (count: number) => ` · ${count} possible leads`,
  },
  /** The catalogue chat (ccht AssistantPanel); unlisted wording comes from the library's neutral defaults. */
  chat: {
    mcpUrl: 'https://c4.corbet.ch/mcp',
    mcpName: 'cccc',
    storageKey: 'cccc.chat.provider.v1',
    copy: {
      kicker: 'cccc',
      title: 'Catalogue chat',
      tabLabel: 'Chat',
      tabSummary: 'catalogue',
      closeLabel: 'Close chat',
      composerLabel: 'Your question',
      composerPlaceholder: 'Compare devices, modes, prices or evidence…',
      sendLabel: 'Send',
      welcomeTitle: 'Catalogue chat',
      welcomeBody: 'What do you need to capture?',
      welcomeExample: 'Which devices support 4K60 capture on Linux?',
      newConversationLabel: 'New',
      settingsLabel: 'Settings',
      privacyNotice: 'Questions and the catalogue data the assistant reads go to the selected provider.',
      mcpSummary: 'Use cccc in your own assistant (MCP)',
      unavailable: 'No chat provider is available. Open Settings to choose one.',
    },
    /** One line under the conversation: what the assistant can currently see. */
    viewSummary: (selected: number, visible: number, checkedAt: string) =>
      `${selected ? `${selected} selected` : `${visible} visible`} · catalogue ${checkedAt || 'date unknown'}`,
    accountsHint: 'To use your own OpenRouter account, connect it with the Accounts button in the header.',
    rateLimited: 'Pollinations is rate limited. Pick another provider in Settings.',
    relay: {
      label: 'Shared free models',
      attribution: 'Shared free chat',
      unreachable: 'Shared free chat could not be reached.',
      notConfigured: 'Shared free chat is not configured.',
    },
    /** The prompt for the "Ask your own assistant" doors: the current view, then the visitor's draft. */
    doorPrompt: (view: { selected: string[]; visible: number; filters: string; country: string; language: string; checkedAt: string }, draft: string) => [
      'Using the capture hardware catalogue described in https://c4.corbet.ch/llms.txt, help me compare video capture hardware.',
      `Current view: ${view.selected.length ? `${view.selected.length} selected (${view.selected.join(', ')})` : `${view.visible} visible`}, filters ${view.filters}, country ${view.country}, language ${view.language}, catalogue ${view.checkedAt || 'date unknown'}.`,
      draft.trim() ? `Question: ${draft.trim()}` : 'Question: Which of the visible devices fits my use case?',
    ].join(' '),
    toolsUnavailable: 'The catalogue is not loaded.',
  },
  accounts: {
    label: 'Accounts',
    panelId: 'cccc-accounts-panel',
    note: 'Connecting lets the chat use your own OpenRouter account. Your key stays in this browser and is never sent to this site.',
  },
} as const;

/** Interface strings for the static SEO / GEO pages (English only for now). */
export const SITE_NAME = 'C4';
export const SITE_SUBTITLE = 'Capture Card Comparison Catalogue';
export const SITE_URL = 'https://c4.corbet.ch';
export const EXPLORER_LINK_LABEL = 'Open in the explorer';
export const EXPLORER_HOME_LABEL = 'Explorer';
export const NOT_ESTABLISHED = 'Not established';
export const HEADER_TAGLINE = 'Sourced capture hardware research';
export const FOOTER_SOURCE_LABEL = 'Source';
export const FOOTER_CONTRIBUTE_LABEL = 'Contribute';
export const FOOTER_LICENSE_LABEL = 'License: FSL-1.1-ALv2';
export const EDIT_ON_GITLAB_LABEL = 'Edit on GitLab';
export const OPEN_FILTER_LABEL = 'Open this filter in the explorer';
export const SOURCES_HEADING = 'Sources';
export const MODES_HEADING = 'Capture modes';
export const PRICE_HEADING = 'Prices and offers';
export const EVIDENCE_HEADING = 'HDCP and chipset evidence';
export const SPECS_HEADING = 'Specifications';
export const NOTES_HEADING = 'Research notes';
