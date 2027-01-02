/** An invented mail for “Try a sample”. Its signature is real, made for it with dkimpy, and the key that made it is gone. */
export const SAMPLE_MAIL = `Delivered-To: asha@mail.example
Received: by mx2.mail.example with LMTP id 7Yk2; Sat, 02 Jan 2027 09:10:09 +0530
Authentication-Results: mx1.mail.example;
 spf=pass smtp.mailfrom=bounce@send.mailer.example;
 dkim=pass header.d=mailer.example header.s=s1;
 dmarc=fail (p=none) header.from=bank.example
Received: from out7.mailer.example (out7.mailer.example [203.0.113.24])
 by mx1.mail.example (Postfix) with ESMTPS id 4F2A1
 (version=TLSv1.3 cipher=TLS_AES_256_GCM_SHA384)
 for <asha@mail.example>; Sat, 02 Jan 2027 09:10:08 +0530
Return-Path: <bounce@send.mailer.example>
X-Spam-Status: No, score=3.4 required=5.0 tests=[FREEMAIL_REPLYTO=1.2,
 HTML_MESSAGE=0.1, URIBL_ABUSE=2.1] autolearn=no version=4.0.1
DKIM-Signature: v=1; a=rsa-sha256; c=relaxed/relaxed; d=mailer.example;
 i=@mailer.example; q=dns/txt; s=s1; t=1798861203; h=from : reply-to :
 to : subject : date : message-id;
 bh=ayuo+LXrpeKBCJ6EuaX4bHQPQsFKCz9Z6c6emd91D9s=;
 b=TmeVORjKTJP7Kzlg/2jZ4KszWq9yDnhNyihaH0TU+RkDPBGGZWPllBSMy1LXjzNmr+iyD
 EWAOgn9xGcWYuVd5ZGiltOJ93c/5M2wE2mbiPeSbPK93dtEmLDLKDtUwWSmTkiToymoiXjr
 43eTT3Wbn+e0ZsxcmTg/hBvHC7RMruQ=
Received: from office-pc ([198.51.100.83]) by out7.mailer.example with ESMTPSA
 id q12; Sat, 02 Jan 2027 03:40:04 +0000
From: Example Bank <service@bank.example>
Reply-To: support@bank-help.example
To: asha@mail.example
Subject: Your new card is ready
Date: Sat, 2 Jan 2027 09:10:02 +0530
Message-ID: <20270102034002.7731@mailer.example>
MIME-Version: 1.0
Content-Type: text/plain; charset=utf-8

Dear customer,

your new card is ready. Please answer this mail with your phone
number, so that we can send it.

Example Bank
`;

/** What mailer.example would have in its DNS. */
export const SAMPLE_RECORD =
	'v=DKIM1; k=rsa; p=' +
	'MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDZmMADdMJZ2J/iL3iTPmADDr8yw+jrjoH4ZDN6LK/91Wm2pf2YAs9wJxDQ2U9PGxUu71ixff4Eq1RXXzNCMqxyPGlNUfXueWSHsyy/Fc5+WRDKdjrI2sj2ExPwZN7JjTkgvmWgwsvAEFzaFjsUpZCKyEt5lCzkEQOXCFLM+Y5L6QIDAQAB';
