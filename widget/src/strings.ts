export type Lang = 'en' | 'my' | 'ja' | 'zh';
export type Site = 'portfolio' | 'astrid';

export type Strings = {
  open: string;
  title: string;
  about: Record<Site, string>;
  close: string;
  hello: Record<Site, string>;
  ideas: Record<Site, string[]>;
  placeholder: string;
  send: string;
  thinking: string;
  note: string;
  retry: string;
  errors: { failed: string; too_many: string; full: string };
  talk: string;
  connecting: string;
  listening: string;
  speaking: string;
  muted: string;
  mute: string;
  unmute: string;
  hangUp: string;
  ended: string;
  noMic: string;
  callFailed: string;
  callLimit: string;
  /** shown on pages in other languages, because calls are in English */
  english: string;
  phone: string;
};

export const strings: Record<Lang, Strings> = {
  en: {
    open: 'Ask a question',
    title: 'AI assistant',
    about: { portfolio: 'About Aung Htet Lin', astrid: 'About the Astrid studio' },
    close: 'Close',
    hello: {
      portfolio: 'Hi! Ask me about Aung’s work and skills, leave a message or book a meeting with Aung.',
      astrid: 'Hi! Ask me about the studio, our work or prices, leave a message or book a meeting.',
    },
    ideas: {
      portfolio: ['What does Aung do?', 'Is Aung open to remote work?', 'I’d like to leave a message', 'I’d like to book a meeting'],
      astrid: ['What does a website cost?', 'How does a project go?', 'I’d like to leave a message', 'I’d like to book a meeting'],
    },
    placeholder: 'Write a message',
    send: 'Send',
    thinking: 'Thinking',
    note: 'AI can be wrong. Chats are deleted after 30 days.',
    retry: 'Try again',
    errors: {
      failed: 'That didn’t work.',
      too_many: 'You’ve reached today’s limit. Please use the contact form instead.',
      full: 'The assistant has reached its limit for now. Please use the contact form instead.',
    },
    talk: 'Talk instead',
    connecting: 'Connecting',
    listening: 'Listening. Just speak.',
    speaking: 'Answering',
    muted: 'Your microphone is off',
    mute: 'Mute',
    unmute: 'Unmute',
    hangUp: 'End call',
    ended: 'Call ended.',
    noMic: 'The microphone is blocked. Allow it for this site in your browser, then try again.',
    callFailed: 'The call didn’t connect. Please try again, or write instead.',
    callLimit: 'Calls have reached their limit for now. Please write instead.',
    english: 'Calls are in English.',
    phone: 'Or call {number}',
  },
  my: {
    open: 'မေးမြန်းရန်',
    title: 'AI လက်ထောက်',
    about: { portfolio: 'Aung Htet Lin အကြောင်း', astrid: 'Astrid စတူဒီယို အကြောင်း' },
    close: 'ပိတ်ရန်',
    hello: {
      portfolio: 'မင်္ဂလာပါ။ Aung ရဲ့ အလုပ်နဲ့ ကျွမ်းကျင်မှုတွေအကြောင်း မေးနိုင်သလို စာချန်ထားတာ၊ တွေ့ဆုံဖို့ ချိန်းတာလည်း လုပ်နိုင်ပါတယ်။',
      astrid: 'မင်္ဂလာပါ။ စတူဒီယို၊ လက်ရာတွေနဲ့ ဈေးနှုန်းအကြောင်း မေးနိုင်သလို စာချန်ထားတာ၊ တွေ့ဆုံဖို့ ချိန်းတာလည်း လုပ်နိုင်ပါတယ်။',
    },
    ideas: {
      portfolio: ['Aung က ဘာလုပ်လဲ?', 'အဝေးကနေ အလုပ်လက်ခံလား?', 'စာ ချန်ထားချင်ပါတယ်', 'တွေ့ဆုံဖို့ ချိန်းချင်ပါတယ်'],
      astrid: ['ဝဘ်ဆိုက်တစ်ခု ဘယ်လောက်ကျလဲ?', 'ပရောဂျက်ကို ဘယ်လို လုပ်ဆောင်လဲ?', 'စာ ချန်ထားချင်ပါတယ်', 'တွေ့ဆုံဖို့ ချိန်းချင်ပါတယ်'],
    },
    placeholder: 'စာရေးပါ',
    send: 'ပို့ရန်',
    thinking: 'စဉ်းစားနေသည်',
    note: 'AI က မှားနိုင်ပါတယ်။ စကားပြောမှတ်တမ်းကို ရက် ၃၀ ကြာရင် ဖျက်ပါတယ်။',
    retry: 'ထပ်ကြိုးစားရန်',
    errors: {
      failed: 'မအောင်မြင်ပါ။',
      too_many: 'ဒီနေ့အတွက် ကန့်သတ်ချက် ပြည့်သွားပါပြီ။ ဆက်သွယ်ရန် ဖောင်ကို သုံးပေးပါ။',
      full: 'လောလောဆယ် ကန့်သတ်ချက် ပြည့်နေပါတယ်။ ဆက်သွယ်ရန် ဖောင်ကို သုံးပေးပါ။',
    },
    talk: 'အသံနဲ့ ပြောရန်',
    connecting: 'ချိတ်ဆက်နေသည်',
    listening: 'နားထောင်နေပါတယ်။ ပြောပါ။',
    speaking: 'ဖြေနေပါတယ်',
    muted: 'မိုက်ခရိုဖုန်း ပိတ်ထားပါတယ်',
    mute: 'အသံပိတ်ရန်',
    unmute: 'အသံဖွင့်ရန်',
    hangUp: 'ဖုန်းချရန်',
    ended: 'ဖုန်းပြောဆိုမှု ပြီးပါပြီ။',
    noMic: 'မိုက်ခရိုဖုန်း ပိတ်ထားပါတယ်။ ဘရောက်ဇာမှာ ဒီဆိုက်အတွက် ခွင့်ပြုပြီး ထပ်ကြိုးစားပါ။',
    callFailed: 'ချိတ်ဆက်လို့ မရပါ။ ထပ်ကြိုးစားပါ၊ ဒါမှမဟုတ် စာနဲ့ မေးပါ။',
    callLimit: 'ဖုန်းပြောဆိုမှု ကန့်သတ်ချက် ပြည့်နေပါတယ်။ စာနဲ့ မေးပေးပါ။',
    english: 'အသံနဲ့ ပြောရင် အင်္ဂလိပ်လိုသာ ရပါတယ်။',
    phone: 'ဒါမှမဟုတ် {number} ကို ခေါ်ပါ',
  },
  ja: {
    open: '質問する',
    title: 'AI アシスタント',
    about: { portfolio: 'Aung Htet Lin について', astrid: 'Astrid スタジオについて' },
    close: '閉じる',
    hello: {
      portfolio: 'こんにちは。Aung の仕事やスキルについてお尋ねください。伝言や打ち合わせの予約も承ります。',
      astrid: 'こんにちは。スタジオや実績、料金についてお尋ねください。伝言や打ち合わせの予約も承ります。',
    },
    ideas: {
      portfolio: ['Aung はどんな仕事をしていますか？', 'リモートの仕事はできますか？', '伝言を残したいです', '打ち合わせを予約したいです'],
      astrid: ['Web サイトはいくらですか？', 'プロジェクトはどう進みますか？', '伝言を残したいです', '打ち合わせを予約したいです'],
    },
    placeholder: 'メッセージを入力',
    send: '送信',
    thinking: '考えています',
    note: 'AI は間違えることがあります。会話は 30 日後に削除されます。',
    retry: 'もう一度試す',
    errors: {
      failed: 'うまくいきませんでした。',
      too_many: '本日の上限に達しました。お問い合わせフォームをご利用ください。',
      full: '現在、利用上限に達しています。お問い合わせフォームをご利用ください。',
    },
    talk: '音声で話す',
    connecting: '接続中',
    listening: '聞いています。お話しください。',
    speaking: '回答中',
    muted: 'マイクはオフです',
    mute: 'ミュート',
    unmute: 'ミュート解除',
    hangUp: '通話を終える',
    ended: '通話が終了しました。',
    noMic: 'マイクがブロックされています。ブラウザでこのサイトに許可してから、もう一度お試しください。',
    callFailed: '接続できませんでした。もう一度試すか、文字でお尋ねください。',
    callLimit: '通話は現在上限に達しています。文字でお尋ねください。',
    english: '音声は英語のみです。',
    phone: 'お電話は {number}',
  },
  zh: {
    open: '提问',
    title: 'AI 助手',
    about: { portfolio: '关于 Aung Htet Lin', astrid: '关于 Astrid 工作室' },
    close: '关闭',
    hello: {
      portfolio: '你好！可以问我 Aung 的工作和技能，也可以留言或预约会议。',
      astrid: '你好！可以问我工作室、作品或价格，也可以留言或预约会议。',
    },
    ideas: {
      portfolio: ['Aung 是做什么的？', 'Aung 接受远程工作吗？', '我想留言', '我想预约会议'],
      astrid: ['做一个网站要多少钱？', '项目怎么进行？', '我想留言', '我想预约会议'],
    },
    placeholder: '输入消息',
    send: '发送',
    thinking: '正在思考',
    note: 'AI 可能会出错。对话会在 30 天后删除。',
    retry: '再试一次',
    errors: {
      failed: '没有成功。',
      too_many: '你已达到今天的上限，请使用联系表单。',
      full: '助手目前已达到使用上限，请使用联系表单。',
    },
    talk: '语音对话',
    connecting: '正在连接',
    listening: '正在听，请说话。',
    speaking: '正在回答',
    muted: '麦克风已关闭',
    mute: '静音',
    unmute: '取消静音',
    hangUp: '结束通话',
    ended: '通话已结束。',
    noMic: '麦克风被阻止了。请在浏览器中允许本网站使用麦克风，然后再试一次。',
    callFailed: '通话没有接通。请再试一次，或改用文字。',
    callLimit: '通话目前已达到上限，请改用文字。',
    english: '语音仅支持英语。',
    phone: '或拨打 {number}',
  },
};
