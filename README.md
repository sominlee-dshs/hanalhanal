# 한알한알

어린이집 포도알 스티커판처럼, 하루 목표를 지키면 포도알이 하나씩 채워지는 계획 웹앱이에요.

- `index.html` 한 파일로 돌아가요. 서버 없이 브라우저 저장소(localStorage)에 기록해요.
- `podong.webp`, `podong_green.webp` 는 캐릭터 포동이 그림이에요.

## 미리 보기

`index.html` 을 브라우저로 열면 돼요. Vercel이나 Netlify에 이 저장소를 연결하면 별도 설정 없이 바로 배포돼요.

## 서버 저장과 관리자 화면

- `config.js` 에 Supabase Project URL 과 anon key 를 넣으면 기록이 서버(`records` 테이블)에도 저장돼요. 비워 두면 예전처럼 브라우저에만 저장돼요.
- 이름 + 비밀번호로 로그인해요. 처음 적는 이름이면 계정이 만들어지고, 로그인하면 서버 기록과 그 기기 기록을 합쳐요(지워지는 것 없이). 예전 사용자는 비밀번호를 정하면 그 기기 기록이 계정으로 옮겨져요.
- 테이블과 권한 설정은 `supabase/setup.sql` 을 Supabase SQL Editor 에서 실행하면 돼요. Authentication 설정에서 Email 의 'Confirm email' 은 꺼 주세요.
- `/admin` 은 `admins` 테이블에 등록된 계정만 모든 사용자의 포도판과 일기를 볼 수 있어요.
