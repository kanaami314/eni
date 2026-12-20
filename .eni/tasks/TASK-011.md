---
id: TASK-011
kind: task
title: ローカル API を他サイトからの操作（CSRF・DNS リバインディング）から守る
status: done
priority: must
links:
  - REQ-001
  - ARCH-001
created: 2026-12-20T02:43:08.320Z
updated: 2026-12-20T02:43:08.320Z
---

`eni serve` の API が Origin・Host を確かめていなかったため、ブラウザで開いた別サイトから成果物の作成・削除や issue 作成ができた。

- 許可したホスト名（既定はループバック）以外の Host は 403
- 書き込みは Origin が同じオリジンのときだけ受け付ける。Origin がなく Sec-Fetch-Site が cross-site なら 403
- `--host` と環境変数 ENI_ALLOWED_HOSTS で許可するホスト名を足せる
