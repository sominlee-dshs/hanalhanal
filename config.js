/* 한알한알 서버 저장 설정.
   Supabase 프로젝트의 Project URL 과 anon(public) key 를 넣으면 기록이 서버에도 저장돼요.
   비워 두면 예전처럼 이 기기 브라우저에만 저장돼요.
   anon key 는 공개용 키라서 여기 적어도 괜찮아요. service_role 키는 절대 넣지 마세요. */
window.HANAL_CLOUD = {
  url: 'https://vpklpvmaxowzipdfzlhj.supabase.co',
  anonKey: 'sb_publishable_Dze0LSsBvHTHZ0K69Phs9A_HpwonkRj',
  // 포동이 알림(웹 푸시)용 공개 키. 공개해도 괜찮은 값이에요.
  vapidKey: 'BD_DQc11ES1qKhu4JnlKef2WpSZiL47jUwTFGqn7GVblq5lg6QxUYe-pX_Tu9aCgw58O9hdxzaD7KhceMyh7Wus'
};
