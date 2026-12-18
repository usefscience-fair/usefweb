# Amazon SES: text for "Request production access"

SES console → Account dashboard → **Request production access**.

- Mail type: **Transactional**
- Website URL: https://CHANGE-ME-DOMAIN
- Use case description (paste, then fix the numbers if you expect more):

```
We run the registration site for USEF (Uzbekistan Science & Engineering Fair), a national
science fair for high-school students (grades 9-11) across Uzbekistan.

Amazon SES will send only transactional sign-in e-mails: when a student enters their e-mail
address on our sign-in page, they receive a one-time 6-digit login code. We send nothing else:
no newsletters, no marketing, no purchased or imported lists. Every e-mail goes to an address
that the recipient typed in themselves a few seconds earlier.

Expected volume: about 1,000-3,000 students, a peak of roughly 500-1,500 e-mails per day during
the registration period (until 8 January 2027), and far less afterwards.

Bounces and complaints: the sending domain is verified with DKIM and has a DMARC record.
An address that hard-bounces is simply not usable for sign-in; the student sees an error and
can sign in with another address or with Telegram. We monitor bounce and complaint rates in the
SES account dashboard and will act if they rise.
```

The review is done by e-mail inside the support case that opens automatically. It usually takes
about a day but can take longer, and a refusal does not say why. If they ask questions, answer
in the same case.
