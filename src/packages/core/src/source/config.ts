/**
 * 渠道配置的表单自描述。
 *
 * 每个渠道的配置项差别很大（BOSS 是城市 + 打招呼语，Greenhouse 是 board token 列表，
 * 智联是账号 + 行业），所以表单不写死在界面里，而是由渠道实现自己声明字段，
 * 渲染层只负责按类型渲染。新增一个渠道时不用改设置页。
 *
 * 「启用」不在这里：它属于渠道在列表里的开关，不随表单提交。
 */

/** 渠道提供的文案：实现方自己给出中英两份，界面按当前语言取 */
export interface SourceText {
  zh: string
  en: string
}

export type SourceConfigFieldType =
  | 'text'
  | 'password'
  | 'number'
  | 'select'
  | 'switch'
  | 'textarea'

export interface SourceConfigOption {
  value: string
  label: SourceText
}

export interface SourceConfigField {
  /** 存进配置对象的键，同一渠道内唯一 */
  key: string
  label: SourceText
  type: SourceConfigFieldType
  placeholder?: SourceText
  /** 字段下方的补充说明，讲清楚「填什么」而不是「这是什么」 */
  help?: SourceText
  required?: boolean
  /** select 的候选项 */
  options?: SourceConfigOption[]
  /** number 的取值范围与单位 */
  min?: number
  max?: number
  unit?: SourceText
  /** 仅在另一个字段取到指定值时显示，用于同一渠道下互斥的配置 */
  showWhen?: { key: string; equals: string | number | boolean }
  /** 未填写时的初始值 */
  fallback?: string | number | boolean
}

export interface SourceConfigGroup {
  title?: SourceText
  desc?: SourceText
  fields: SourceConfigField[]
}

/**
 * 渠道的出网要求。
 *
 * 海外平台在国内多数网络环境下无法直连，需要经由代理访问。这里由渠道自己声明
 * 「是否需要代理」以及原因，设置页据此渲染统一的代理配置区（开关 + 地址 + 认证），
 * 不必每个渠道重复声明一遍代理字段。
 */
export interface SourceNetworkPolicy {
  /** 是否建议默认走代理；用户仍可在表单里关掉（本机已有全局代理时） */
  proxyRecommended: boolean
  /** 说明为什么需要代理，写在配置区标题下方 */
  hint?: SourceText
}

/**
 * 需要外部签发的连接令牌（而不是账号密码 / 浏览器会话）的渠道。
 *
 * 界面按这份声明渲染一个通用连接区：连接动作在主进程完成，令牌不回传渲染层。
 */
export interface SourceConnectionSchema {
  title: SourceText
  desc: SourceText
  codeLabel: SourceText
  codePlaceholder: SourceText
  help: SourceText
  action: SourceText
  connected: SourceText
  disconnected: SourceText
  disconnect: SourceText
}

/** 渠道专属的配置声明 */
export interface SourceConfigSchema {
  /** 渠道名之后的分组标题，例如「BOSS 直聘专属配置」 */
  title: SourceText
  desc?: SourceText
  groups: SourceConfigGroup[]
  /** 出网要求：声明了就在表单里多一块「网络访问」 */
  network?: SourceNetworkPolicy
  /** 需要粘贴连接码 / 设备码的渠道 */
  connection?: SourceConnectionSchema
}

/** 配置值的集合。只允许标量，便于存成 JSON 与跨 IPC */
export type SourceConfigValues = Record<string, string | number | boolean>

// ---------------------------------------------------------------- 内置渠道声明

/**
 * 当前内置渠道的表单声明。
 *
 * 真实适配器接入后，这份声明由适配器随 JobSource 一起提供（见 JobSource.configSchema）；
 * 现在适配器尚未实现，先按渠道元信息集中声明，界面层不需要知道任何渠道名。
 */
export const SOURCE_CONFIG_SCHEMAS: Record<string, SourceConfigSchema> = {
  boss: {
    title: { zh: 'BOSS 直聘专属配置', en: 'BOSS Zhipin options' },
    desc: {
      zh: '登录态保存在本机浏览器，不需要在这里填密码。',
      en: 'The session lives in the local browser profile; no password is stored here.'
    },
    groups: [
      {
        fields: [
          {
            key: 'city',
            label: { zh: '城市', en: 'City' },
            type: 'select',
            fallback: 'national',
            options: [
              { value: 'national', label: { zh: '全国', en: 'Nationwide' } },
              { value: 'beijing', label: { zh: '北京', en: 'Beijing' } },
              { value: 'shanghai', label: { zh: '上海', en: 'Shanghai' } },
              { value: 'shenzhen', label: { zh: '深圳', en: 'Shenzhen' } },
              { value: 'hangzhou', label: { zh: '杭州', en: 'Hangzhou' } }
            ]
          },
          {
            key: 'keyword',
            label: { zh: '搜索关键词', en: 'Search keyword' },
            type: 'text',
            placeholder: { zh: '前端工程师', en: 'Frontend engineer' },
            help: {
              zh: '与档案里的职位方向一起生效，留空则只用档案条件',
              en: 'Combined with the profile target role; leave empty to use the profile only'
            }
          },
          {
            key: 'greeting',
            label: { zh: '打招呼语', en: 'Greeting message' },
            type: 'textarea',
            placeholder: { zh: '你好，看到你们在招聘…', en: 'Hi, I noticed you are hiring…' },
            help: {
              zh: '站内沟通型渠道在首次联系时自动发送，支持 {name} 占位符',
              en: 'Sent on first contact for in-app channels; supports the {name} placeholder'
            }
          },
          {
            key: 'dailyApply',
            label: { zh: '每日自动投递上限', en: 'Daily auto-apply cap' },
            type: 'number',
            min: 1,
            max: 50,
            unit: { zh: '次', en: 'per day' },
            fallback: 10
          },
          {
            key: 'syncRead',
            label: { zh: '同步已读会话', en: 'Sync read conversations' },
            type: 'switch',
            fallback: true,
            help: {
              zh: '关闭后只在应用内标记已读，不回写站点',
              en: 'When off, read state stays inside the app'
            }
          }
        ]
      }
    ]
  },

  linkedin: {
    title: { zh: 'LinkedIn 专属配置', en: 'LinkedIn options' },
    desc: {
      zh: '走已登录的浏览器会话抓取公开职位列表。',
      en: 'Scrapes public listings through the signed-in browser session.'
    },
    groups: [
      {
        fields: [
          {
            key: 'market',
            label: { zh: '职位市场', en: 'Job market' },
            type: 'select',
            fallback: 'global',
            options: [
              { value: 'global', label: { zh: '全球', en: 'Global' } },
              { value: 'cn', label: { zh: '中国', en: 'China' } },
              { value: 'sg', label: { zh: '新加坡', en: 'Singapore' } },
              { value: 'remote', label: { zh: '仅远程', en: 'Remote only' } }
            ]
          },
          {
            key: 'postingLang',
            label: { zh: '职位语言', en: 'Posting language' },
            type: 'select',
            fallback: 'any',
            options: [
              { value: 'any', label: { zh: '不限', en: 'Any' } },
              { value: 'en', label: { zh: '英文', en: 'English' } },
              { value: 'zh', label: { zh: '中文', en: 'Chinese' } }
            ]
          },
          {
            key: 'easyApply',
            label: { zh: '优先 Easy Apply', en: 'Prefer Easy Apply' },
            type: 'switch',
            fallback: true,
            help: {
              zh: '开启后只把可在站内一键投递的岗位排到前面',
              en: 'Surfaces jobs that can be applied to in one click'
            }
          },
          {
            key: 'companies',
            label: { zh: '公司白名单', en: 'Company allowlist' },
            type: 'textarea',
            placeholder: { zh: '每行一个公司名，留空表示不限', en: 'One company per line; empty means no limit' }
          },
          {
            key: 'limit',
            label: { zh: '单次抓取上限', en: 'Max items per run' },
            type: 'number',
            min: 10,
            max: 500,
            unit: { zh: '条', en: 'items' },
            fallback: 100
          }
        ]
      }
    ],
    network: {
      proxyRecommended: true,
      hint: {
        zh: 'LinkedIn 在国内多数网络环境下无法直连，需要经由代理访问。',
        en: 'LinkedIn is not reachable from most networks in mainland China without a proxy.'
      }
    }
  },

  greenhouse: {
    title: { zh: 'Greenhouse 专属配置', en: 'Greenhouse options' },
    desc: {
      zh: '公开职位接口，不需要登录。按 board token 抓取指定公司的职位。',
      en: 'Public job API, no sign-in needed. Fetches postings per company board token.'
    },
    groups: [
      {
        fields: [
          {
            key: 'boards',
            label: { zh: 'Board Token', en: 'Board tokens' },
            type: 'textarea',
            required: true,
            placeholder: { zh: 'anthropic\nstripe\nfigma', en: 'anthropic\nstripe\nfigma' },
            help: {
              zh: '每行一个，取自公司招聘页地址 boards.greenhouse.io/<token>',
              en: 'One per line, taken from boards.greenhouse.io/<token>'
            }
          },
          {
            key: 'apiVersion',
            label: { zh: '接口版本', en: 'API version' },
            type: 'select',
            fallback: 'v1',
            options: [
              { value: 'v1', label: { zh: 'v1（兼容性最好）', en: 'v1 (most compatible)' } },
              { value: 'v3', label: { zh: 'v3（含结构化字段）', en: 'v3 (structured fields)' } }
            ]
          },
          {
            key: 'includeDrafts',
            label: { zh: '包含未发布职位', en: 'Include unpublished jobs' },
            type: 'switch',
            fallback: false,
            help: {
              zh: '部分 board 会返回草稿岗位，开启后可能抓到已下线的职位',
              en: 'Some boards return drafts; enabling may surface delisted jobs'
            }
          }
        ]
      }
    ],
    network: {
      proxyRecommended: true,
      hint: {
        zh: 'Greenhouse 的职位接口在部分网络环境下连接不稳定，建议经由代理访问。',
        en: 'The Greenhouse job API is unreliable on some networks; a proxy is recommended.'
      }
    }
  },

  ashby: {
    title: { zh: 'Ashby 专属配置', en: 'Ashby options' },
    groups: [
      {
        fields: [
          {
            key: 'org',
            label: { zh: 'Organization Slug', en: 'Organization slug' },
            type: 'text',
            required: true,
            placeholder: { zh: 'jobs.ashbyhq.com/<slug>', en: 'jobs.ashbyhq.com/<slug>' }
          },
          {
            key: 'channel',
            label: { zh: '取数方式', en: 'Data channel' },
            type: 'select',
            fallback: 'api',
            options: [
              { value: 'api', label: { zh: 'GraphQL 接口', en: 'GraphQL API' } },
              { value: 'page', label: { zh: '公开列表页', en: 'Public job board' } }
            ]
          },
          {
            key: 'endpoint',
            label: { zh: '自定义接口地址', en: 'Custom endpoint' },
            type: 'text',
            placeholder: { zh: 'https://jobs.ashbyhq.com/api/non-user-graphql', en: 'https://jobs.ashbyhq.com/api/non-user-graphql' },
            showWhen: { key: 'channel', equals: 'api' },
            help: {
              zh: '留空使用默认地址；企业版私有部署时填自己的域名',
              en: 'Leave empty for the default; set it for self-hosted instances'
            }
          },
          {
            key: 'includeClosed',
            label: { zh: '包含已关闭职位', en: 'Include closed jobs' },
            type: 'switch',
            fallback: false
          }
        ]
      }
    ],
    network: {
      proxyRecommended: true,
      hint: {
        zh: 'Ashby 部署在海外，部分网络环境下需要代理才能访问。',
        en: 'Ashby is hosted overseas; some networks need a proxy to reach it.'
      }
    }
  },

  liepin: {
    title: { zh: '猎聘专属配置', en: 'Liepin options' },
    desc: {
      zh: '账号密码只用于换取会话，明文不落库。',
      en: 'Credentials are only exchanged for a session; the plaintext is never stored.'
    },
    groups: [
      {
        fields: [
          {
            key: 'account',
            label: { zh: '登录账号', en: 'Account' },
            type: 'text',
            placeholder: { zh: '手机号', en: 'Phone number' }
          },
          {
            key: 'password',
            label: { zh: '密码', en: 'Password' },
            type: 'password',
            placeholder: { zh: '只保存加密后的会话凭据', en: 'Only an encrypted session is kept' }
          },
          {
            key: 'city',
            label: { zh: '城市', en: 'City' },
            type: 'select',
            fallback: 'beijing',
            options: [
              { value: 'beijing', label: { zh: '北京', en: 'Beijing' } },
              { value: 'shanghai', label: { zh: '上海', en: 'Shanghai' } },
              { value: 'shenzhen', label: { zh: '深圳', en: 'Shenzhen' } },
              { value: 'chengdu', label: { zh: '成都', en: 'Chengdu' } }
            ]
          },
          {
            key: 'onlyWithContact',
            label: { zh: '只抓有联系方式的职位', en: 'Only jobs with contact info' },
            type: 'switch',
            fallback: true
          }
        ]
      }
    ]
  },

  abetterpath: {
    title: { zh: 'abetterpath 专属配置', en: 'abetterpath options' },
    desc: {
      zh: '官方 Agent 接口，岗位与公司字段都是结构化的。读取需要连接，免费账号每天 30 条。',
      en: 'Official Agent API with structured job and company fields. Reading needs a connection; free accounts get 30 records a day.'
    },
    connection: {
      title: { zh: '账号连接', en: 'Account connection' },
      desc: {
        zh: '在 abetterpath 账号页复制「我的连接码」（以 abpc_ 开头），粘贴后应用只换取一次令牌并加密保存在本机。',
        en: 'Copy "my connect code" (starts with abpc_) from your abetterpath account page. The app exchanges it once for a token and stores it encrypted on this device.'
      },
      codeLabel: { zh: '连接码', en: 'Connect code' },
      codePlaceholder: { zh: 'abpc_…', en: 'abpc_…' },
      help: {
        zh: '连接码 15 分钟内有效且只能用一次；令牌可在 abetterpath 账号页随时撤销。',
        en: 'A connect code is valid for 15 minutes and can be used once; the token can be revoked any time from your abetterpath account.'
      },
      action: { zh: '连接', en: 'Connect' },
      connected: { zh: '已连接', en: 'Connected' },
      disconnected: { zh: '未连接', en: 'Not connected' },
      disconnect: { zh: '断开连接', en: 'Disconnect' }
    },
    groups: [
      {
        fields: [
          {
            key: 'pageSize',
            label: { zh: '每轮条数', en: 'Items per run' },
            type: 'number',
            fallback: 20,
            min: 1,
            max: 20,
            unit: { zh: '条', en: 'items' },
            help: {
              zh: '免费账号每天 30 条，默认一轮 20 条；调大只会更快用完当天额度',
              en: 'Free accounts get 30 records a day; 20 per run is already close to the daily cap'
            }
          }
        ]
      }
    ],
    network: {
      proxyRecommended: true,
      hint: {
        zh: 'abetterpath 是海外站点，国内多数网络环境需要经由代理访问。',
        en: 'abetterpath is hosted overseas; a proxy is usually needed from mainland China.'
      }
    }
  },

  dejob: {
    title: { zh: 'DeJob 专属配置', en: 'DeJob options' },
    desc: {
      zh: '读取 DeJob 的公开接口，不需要登录。岗位的联系方式只有登录后才给，这里不取。站点限流很紧，抓太频繁会被锁几个小时。',
      en: 'Reads the public DeJob API without signing in. Job contacts need a login, so they are not fetched. The site rate-limits hard: too many requests locks you out for hours.'
    },
    groups: [
      {
        fields: [
          {
            key: 'pages',
            label: { zh: '每轮翻几页', en: 'Pages per run' },
            type: 'number',
            fallback: 1,
            min: 1,
            max: 3,
            unit: { zh: '页', en: 'pages' },
            help: {
              zh: '一页 60 条，页间会停 1.5 秒。日常增量一页就够；只有首次铺基线才调到 2–3 页，翻多了会触发 429（冷却可能长达数小时）',
              en: '60 jobs a page, with a 1.5s pause between pages. One page covers daily changes; use 2-3 only for the first baseline, since more can trigger a 429 (cool-down may last hours)'
            }
          }
        ]
      }
    ]
  },

  v2ex: {
    title: { zh: 'V2EX 专属配置', en: 'V2EX options' },
    desc: {
      zh: '抓取酷工作节点的公开帖子，不需要登录。',
      en: 'Reads public posts from the Jobs node; no sign-in needed.'
    },
    groups: [
      {
        fields: [
          {
            key: 'node',
            label: { zh: '节点', en: 'Node' },
            type: 'text',
            fallback: 'jobs',
            placeholder: { zh: 'jobs', en: 'jobs' },
            help: {
              zh: '默认酷工作（jobs）。换其他节点也能抓，但抽取规则只对招聘帖调过',
              en: 'Defaults to jobs. Other nodes work, but the extractor is tuned for hiring posts'
            }
          },
          {
            key: 'onlyWithContact',
            label: { zh: '只保留有联系方式的帖子', en: 'Only posts with contact info' },
            type: 'switch',
            fallback: false,
            help: {
              zh: '跳过既没有邮箱也没有外链的帖子——它们只能人工去原帖投递',
              en: 'Skips posts with neither email nor link; those can only be applied to by hand'
            }
          }
        ]
      }
    ]
  },

  zhilian: {
    title: { zh: '智联招聘专属配置', en: 'Zhaopin options' },
    groups: [
      {
        fields: [
          {
            key: 'account',
            label: { zh: '登录账号', en: 'Account' },
            type: 'text',
            placeholder: { zh: '手机号', en: 'Phone number' }
          },
          {
            key: 'industry',
            label: { zh: '行业', en: 'Industry' },
            type: 'select',
            fallback: 'internet',
            options: [
              { value: 'internet', label: { zh: '互联网 / 软件', en: 'Internet / software' } },
              { value: 'finance', label: { zh: '金融', en: 'Finance' } },
              { value: 'manufacture', label: { zh: '制造业', en: 'Manufacturing' } },
              { value: 'any', label: { zh: '不限', en: 'Any' } }
            ]
          },
          {
            key: 'degree',
            label: { zh: '学历要求下限', en: 'Minimum degree' },
            type: 'select',
            fallback: 'bachelor',
            options: [
              { value: 'any', label: { zh: '不限', en: 'Any' } },
              { value: 'bachelor', label: { zh: '本科', en: "Bachelor's" } },
              { value: 'master', label: { zh: '硕士', en: "Master's" } }
            ]
          },
          {
            key: 'intervalSec',
            label: { zh: '翻页间隔', en: 'Page interval' },
            type: 'number',
            min: 2,
            max: 60,
            unit: { zh: '秒', en: 'sec' },
            fallback: 5,
            help: {
              zh: '间隔太短容易被风控拦截',
              en: 'Too short an interval tends to trip rate limiting'
            }
          }
        ]
      }
    ]
  }
}

/** 取某个渠道的表单声明；未声明的渠道返回 null，界面只显示基础配置 */
export function sourceConfigSchemaOf(sourceId: string): SourceConfigSchema | null {
  return SOURCE_CONFIG_SCHEMAS[sourceId] ?? null
}
