# 2027년 B급 하드락방

합주 동호회 방. 로그인 없이 카톡 링크로 열어서 참석 응답하고, 곡의 빈 파트에 참여해요.

- **이번 합주**: D-day 티켓, 참석 응답, 확정곡 n/6, 내 파트, 송폼 재생목록 카톡 복사
- **곡**: 합주별 곡 목록, 파트 참여·취소, 곡 올리기, 빈자리 거르기
- **일정**: 정기 합주 4회 달력·응답, 번개 합주 토요일 투표, 달별 공지
- **기록**: 지난 합주 셋리스트, 곡 검색, 누적 참여 순위

## 구조

```
index.html          화면 뼈대
css/app.css         디자인
js/config.js        서버 주소 (비우면 체험 모드)
js/api.js           데이터 어댑터 (체험 모드 / 구글 시트)
js/app.js           화면과 동작
assets/             로고, 파비콘, 공유 이미지
apps-script/        구글 시트 서버 (Code.gs + 설치 안내)
docs/shots/         화면 캡처
```

빌드 과정이 없어요. 파일 그대로 올리면 돼요.

## 올리기 (GitHub Pages)

1. 이 저장소를 GitHub에 올려요.
2. 저장소 **Settings → Pages → Branch: main / (root) → Save**
3. 1~2분 뒤 나오는 주소를 카톡방에 공유해요.

카톡 미리보기 이미지가 보이게 하려면 `index.html`의 `og:image` 를 전체 주소(예: `https://아이디.github.io/band-room/assets/og.png`)로 바꿔 주세요.

## 구글 시트 연결

`js/config.js` 가 비어 있으면 **체험 모드**예요. 입력이 그 기기에만 저장돼요.
모두가 같은 데이터를 보려면 [apps-script/README.md](apps-script/README.md) 를 따라 서버를 만들고 주소를 `js/config.js` 에 넣어요.

## 내 컴퓨터에서 보기

```
python3 -m http.server 8000
```

브라우저에서 http://localhost:8000 을 열어요. (파일을 더블클릭해서 열면 동작하지 않아요.)
