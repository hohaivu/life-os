export type SlackChannelIntent = "today" | "dump" | "finance" | "wins";

const INTENT_ENV_VARS: Record<SlackChannelIntent, string> = {
  today: "SLACK_TODAY_CHANNEL_ID",
  dump: "SLACK_DUMP_CHANNEL_ID",
  finance: "SLACK_FINANCE_CHANNEL_ID",
  wins: "SLACK_WINS_CHANNEL_ID",
};

export function getSlackChannelId(intent: SlackChannelIntent): string | undefined {
  return process.env[INTENT_ENV_VARS[intent]]?.trim() || undefined;
}

export function slackChannelIntent(channelId: string): SlackChannelIntent | null {
  if (!channelId) return null;
  const intents = Object.keys(INTENT_ENV_VARS) as SlackChannelIntent[];
  return intents.find((intent) => getSlackChannelId(intent) === channelId) ?? null;
}

export const SLACK_INTENT_NOTES: Partial<Record<SlackChannelIntent, string>> = {
  dump: "Tin nhắn này đến từ kênh #dump (ném mọi thứ vào). Tách thành từng ý; ghi việc/ý tưởng bằng `quickCaptureItem` ở trạng thái `idea`, khoản tiền bằng `logFinanceTransaction`; không tự đặt hạn hay cam kết. Trả lời bằng danh sách ngắn những gì đã ghi.",
  finance:
    "Tin nhắn này đến từ kênh #finance. Mặc định đây là giao dịch: ghi bằng `logFinanceTransaction` (ví dụ `cf 45k` = 45.000₫ cà phê; `nhậu 1tr2 chia 4` là hoá đơn đi chung: áp dụng quy tắc chia bill). Nếu số tiền hoặc đơn vị không rõ, hỏi lại một câu thay vì đoán.",
  wins: "Tin nhắn này đến từ kênh #wins (tin vui). Lưu bằng `manageJournal` action `create`, tiêu đề bắt đầu bằng `🎉 Win:`, nội dung là nguyên văn tin nhắn. Trả lời một câu chúc mừng ngắn, không khen lố.",
};
