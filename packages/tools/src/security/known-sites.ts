/**
 * Names that people are often deceived with, and where they really are. Only for saying "looks like …, whose address is …":
 * an address that's on this list isn't called safe, and one that isn't on it isn't called false.
 */

/** When each address below was last opened to see where it leads, or its certificate read where a site only lets browsers in. */
export const CHECKED = '2027-01-02';

export interface KnownSite {
	name: string;
	/** The address that people should know. */
	at: string;
	/** Other domains of its own. What's under one of them belongs to it, too. With a dot first, it's an ending of its own. */
	also?: string;
	/** How its name is written in addresses. */
	words?: string;
	/** The same, where it's so short or common that it only counts as a word of its own: sbi-kyc, but not busbiz. */
	alone?: string;
	/** Real names, or whole addresses, that only look like one of these. */
	not?: string;
}

/** Banks moved to .bank.in by 31 October 2025, as RBI told them to (circular of 22 April 2025). Most still own their old domain. */
const banks: KnownSite[] = [
	{ name: 'State Bank of India', at: 'sbi.bank.in', also: '.sbi sbi.co.in sbicard.com sbilife.co.in sbimf.com sbisecurities.in sbigeneral.in', words: 'onlinesbi statebankofindia yonosbi sbiyono sbionline sbicard', alone: 'sbi' },
	{ name: 'HDFC Bank', at: 'hdfc.bank.in', also: 'hdfcbank.com hdfcbank.net hdfc.com hdfclife.com hdfcergo.com hdfcfund.com hdfcsec.com hdfcsky.com hdfcbk.io', words: 'hdfc' },
	{ name: 'ICICI Bank', at: 'icici.bank.in', also: 'icicibank.com icicidirect.com icicilombard.com iciciprulife.com icicipruamc.com icicihfc.com icicilife.com', words: 'icici icicibank' },
	{ name: 'Axis Bank', at: 'axis.bank.in', also: 'axisbank.com', words: 'axisbank' },
	{ name: 'Kotak Mahindra Bank', at: 'kotak.bank.in', also: 'kotak.com kotaksecurities.com kotakmf.com kotaklife.com kotak811.com kotakneo.com', words: 'kotakbank kotakmahindra', alone: 'kotak', not: 'kodak kotaku' },
	{ name: 'Punjab National Bank', at: 'pnb.bank.in', also: 'pnbindia.in netpnb.com pnbmetlife.com pnbhousing.com', words: 'pnbindia netpnb punjabnationalbank', alone: 'pnb' },
	{ name: 'Bank of Baroda', at: 'bankofbaroda.bank.in', also: 'bankofbaroda.in bankofbaroda.com bankofbaroda.co.in', words: 'bankofbaroda bobworld' },
	{ name: 'Canara Bank', at: 'canarabank.bank.in', also: 'canarabank.com canarabank.in', words: 'canarabank' },
	{ name: 'Union Bank of India', at: 'unionbankofindia.bank.in', also: 'unionbankofindia.co.in', words: 'unionbankofindia' },
	{ name: 'Bank of India', at: 'bankofindia.bank.in', also: 'bankofindia.co.in', words: 'bankofindia' },
	{ name: 'Indian Bank', at: 'indianbank.bank.in', also: 'indianbank.in', words: 'indianbank', not: 'southindianbank.com' },
	{ name: 'IDBI Bank', at: 'idbi.bank.in', also: 'idbibank.in idbibank.co.in idbi.com', words: 'idbibank', alone: 'idbi' },
	{ name: 'IDFC FIRST Bank', at: 'idfcfirst.bank.in', also: 'idfcfirstbank.com idfcbank.com idfcfr.in', words: 'idfc' },
	{ name: 'IndusInd Bank', at: 'indusind.bank.in', also: 'indusind.com', words: 'indusind' },
	{ name: 'YES BANK', at: 'yes.bank.in', also: 'yesbank.in yesbank.co.in', words: 'yesbank' },
	{ name: 'India Post Payments Bank', at: 'ippbonline.bank.in', words: 'ippbonline', alone: 'ippb' },
	{ name: 'Reserve Bank of India', at: 'rbi.org.in', words: 'reservebankofindia', alone: 'rbi' }
];

const payments: KnownSite[] = [
	{ name: 'NPCI', at: 'npci.org.in', also: 'bhimupi.org.in upichalega.com rupay.co.in', words: 'npci bhimupi' },
	{ name: 'PhonePe', at: 'phonepe.com', also: 'phonepe.in phon.pe', words: 'phonepe phonepay' },
	{ name: 'Paytm', at: 'paytm.com', also: 'paytmbank.com paytmmoney.com paytmmall.com paytminsurance.co.in paytm.me paytmpayments.com', words: 'paytm', not: 'paytr' },
	{ name: 'MobiKwik', at: 'mobikwik.com', words: 'mobikwik' },
	{ name: 'Bajaj Finserv', at: 'bajajfinserv.in', also: 'bajajfinservmarkets.in bajajfinservhealth.in bajajfinservsecurities.in', words: 'bajajfinserv bajajfinance' },
	{ name: 'Zerodha', at: 'zerodha.com', also: 'zerodha.in zerodha.net', words: 'zerodha' },
	{ name: 'Groww', at: 'groww.in', words: 'groww', not: 'grow growe growl grown grows growi' }
];

const government: KnownSite[] = [
	{ name: 'IRCTC', at: 'irctc.co.in', also: 'irctctourism.com irctc.com', words: 'irctc' },
	{ name: 'Aadhaar (UIDAI)', at: 'uidai.gov.in', words: 'aadhaar aadhar uidai', not: 'uidapi' },
	{ name: 'Income Tax Department', at: 'incometax.gov.in', words: 'incometax' },
	{ name: 'Parivahan', at: 'parivahan.gov.in', words: 'parivahan echallan' },
	{ name: 'India Post', at: 'indiapost.gov.in', words: 'indiapost indianpost' },
	{ name: 'EPFO', at: 'epfo.gov.in', words: 'epfindia epfoindia', alone: 'epfo' },
	{ name: 'Passport Seva', at: 'passportindia.gov.in', words: 'passportindia passportseva' },
	{ name: 'DigiLocker', at: 'digilocker.gov.in', words: 'digilocker' },
	{ name: 'PM-KISAN', at: 'pmkisan.gov.in', words: 'pmkisan' },
	{ name: 'LIC', at: 'licindia.in', words: 'licindia', alone: 'lic' },
	{ name: 'CIBIL', at: 'cibil.com', also: 'transunioncibil.com', words: 'cibil', not: 'civil ciril' }
];

const everyday: KnownSite[] = [
	{ name: 'Jio', at: 'jio.com', also: 'jiomart.com jiosaavn.com jiohotstar.com jiocinema.com jiofinance.com jioblackrock.com', words: 'jiorecharge', alone: 'jio myjio', not: 'mylio' },
	{ name: 'Airtel', at: 'airtel.in', also: 'airtel.com airtelxstream.in airtelpayments.bank.in airtel.africa airtelkenya.com airtel.co.tz', words: 'airtel' },
	{ name: 'BSNL', at: 'bsnl.co.in', also: 'bsnl.in', words: 'bsnl' },
	{ name: 'Flipkart', at: 'flipkart.com', also: 'flipkart.in flipkartwholesale.com fkrt.it flipkart.net', words: 'flipkart' },
	{ name: 'Meesho', at: 'meesho.com', also: 'meesho.io', words: 'meesho' },
	{ name: 'Myntra', at: 'myntra.com', words: 'myntra', not: 'mantra mintra' },
	{ name: 'Blue Dart', at: 'bluedart.com', words: 'bluedart' },
	{ name: 'Delhivery', at: 'delhivery.com', words: 'delhivery', not: 'delivery' },
	{ name: 'DTDC', at: 'dtdc.com', also: 'dtdc.in', words: 'dtdc' },
	{ name: 'Zomato', at: 'zomato.com', also: 'zomato.in zomato.co.in', words: 'zomato' },
	{ name: 'OLX', at: 'olx.in', also: 'olx.* olx.com olx.com.br', alone: 'olx' },
	{ name: 'Swiggy', at: 'swiggy.com', also: 'swiggy.in swig.gy', words: 'swiggy' }
];

const international: KnownSite[] = [
	{ name: 'Amazon', at: 'amazon.com', also: 'amazon.* amazon.co.uk amazon.co.jp amazon.com.au amazon.com.br amazon.com.mx amazon.com.tr amazon.com.be amazonaws.com amazonpay.in amazonpay.com amazonbusiness.in amazon.jobs amzn.in amzn.to amzn.eu a.co primevideo.com media-amazon.com ssl-images-amazon.com amazontrust.com aboutamazon.com amazon-adsystem.com amazonvideo.com amazonalexa.com amazonaws.com.cn amazonaws.cn amazonaws.eu amazonsilk.com amazoncognito.com amazonses.com amazon-dss.com images-amazon.com amazonworkspaces.com amazoncrl.com siege-amazon.com amazonlightsail.com amazonfiretvapp.com payments-amazon.com assoc-amazon.com amazonappstream.com amazonmusic.com amazon-corp.com amazonworkdocs.com amazon.dev amazon.science amazon.work', words: 'amazon', not: 'amazone amazons amazonia' },
	{ name: 'Google', at: 'google.com', also: 'google.* google.cf google.ga google.ml google.tk google.co.in google.co.uk google.co.jp google.com.br google.com.au google.com.mx google.com.tr google.co.kr google.com.hk google.com.tw google.co.id google.com.sg google.com.vn google.co.th google.com.ar google.com.sa google.co.za google.com.eg google.com.pk google.com.bd google.co.ma .google .youtube .gle googleapis.com googleusercontent.com googlevideo.com google-analytics.com googletagmanager.com googlesyndication.com googleadservices.com googleblog.com googlemail.com googlesource.com googleapps.com googlegroups.com googlehosted.com goo.gl g.co gmail.com youtube.com youtu.be youtube-nocookie.com withgoogle.com withyoutube.com youtubekids.com googlezip.net googledomains.com google.dev google.org google.net google.cat google.play googletagservices.com googleapis.cn thinkwithgoogle.com googlepages.com googlecode.com googleoptimize.com googlebot.com googlers.com googledrive.com youtubeeducation.com googleforwork.com doubleclickbygoogle.com googleplus.com youtube.* youtube.com.br youtube.co.in youtube.co.uk', words: 'google gmail youtube googlepay', alone: 'gpay', not: 'goggle googol grail' },
	{ name: 'Facebook', at: 'facebook.com', also: 'fb.com fb.me fb.watch facebook.net facebookmail.com messenger.com m.me meta.com thefacebook.com facebookblueprint.com facebook-hardware.com facebook.de facebook.com.br', words: 'facebook' },
	{ name: 'Instagram', at: 'instagram.com', also: 'ig.me cdninstagram.com instagr.am', words: 'instagram' },
	{ name: 'WhatsApp', at: 'whatsapp.com', also: 'whatsapp.net wa.me whatsapp.biz whatsappbusiness.com whatsappbrand.com', words: 'whatsapp whatsap watsapp' },
	{ name: 'Telegram', at: 'telegram.org', also: 't.me telegram.me telegram.dog telegra.ph', words: 'telegram', not: 'telegraf letelegramme startelegram presstelegram telegram.com telegram.hr' },
	{ name: 'Microsoft', at: 'microsoft.com', also: '.microsoft live.com office.com office365.com microsoftonline.com microsoft365.com outlook.com hotmail.com msn.com bing.com windows.com azure.com sharepoint.com onedrive.com onmicrosoft.com skype.com xbox.com microsoftstore.com microsoft.net microsoftapp.net microsoftazuread-sso.com microsoftstream.com microsoftpersonalcontent.com aka.ms 1drv.ms microsofttranslator.com microsoft-falcon.net microsoftonline-p.com sharepointonline.com s-microsoft.com microsoftcasualgames.com microsoftonline.us microsoftonline.cn office365.us office365.cn microsoft.us microsoft.ai sharepoint.us sharepoint.cn sharepoint.de outlook.cn outlook.de onedrive.us microsoftcrmportals.com microsoftusercontent.com microsoftazure.us', words: 'microsoft office365 onedrive sharepoint hotmail microsoft365', alone: 'outlook' },
	{ name: 'Apple', at: 'apple.com', also: '.apple icloud.com me.com mac.com itunes.com apple-cloudkit.com apple-dns.net cdn-apple.com apple.co apple.news icloud.com.cn apple-mapkit.com applemusic.com apple.com.cn apple.cn icloud-content.com icloud-content.com.cn appleid.com', words: 'appleid applesupport icloudlogin icloudsupport icloudid findicloud', alone: 'apple icloud itunes', not: 'apply ample appel apples applet imcloud' },
	{ name: 'Netflix', at: 'netflix.com', also: 'netflix.in netflix.net netflixstudios.com netflix.shop netflixtechblog.com', words: 'netflix' },
	{ name: 'PayPal', at: 'paypal.com', also: 'paypal.me paypalobjects.com paypal-corp.com paypal.co.uk paypal.de', words: 'paypal', not: 'paypay' },
	{ name: 'LinkedIn', at: 'linkedin.com', also: 'linkedin.* lnkd.in', words: 'linkedin' },
	{ name: 'X (Twitter)', at: 'x.com', also: 'twitter.com t.co', words: 'twitter', not: 'twister' },
	{ name: 'Steam', at: 'steampowered.com', also: 'steamcommunity.com s.team', words: 'steamcommunity steampowered' },
	{ name: 'Discord', at: 'discord.com', also: 'discord.gg discordapp.com discordapp.net discord.media discord.new discord.gift discordstatus.com discord.dev discordsays.com', words: 'discord', not: 'discard' },
	{ name: 'Dropbox', at: 'dropbox.com', also: 'dropboxusercontent.com db.tt dropbox-dns.com dropboxapi.com dropboxstatic.com getdropbox.com dropboxbusiness.com dropboxforum.com dropbox.tech', words: 'dropbox' },
	{ name: 'Docusign', at: 'docusign.com', also: 'docusign.net docusign.ca docusign.co.uk', words: 'docusign' },
	{ name: 'Adobe', at: 'adobe.com', also: '.adobe adobelogin.com adobe.io adobedtm.com adobesign.com adobestock.com adobeaemcloud.com adobe.net adobedc.net adobeconnect.com adobepass.com adoberesources.net adobeprojectm.com adobeprimetime.com adobetag.com adobe.co.jp adobe.de adobe.ly', words: 'adobe', not: 'abode adobo adore doradobet' },
	{ name: 'eBay', at: 'ebay.com', also: 'ebay.* ebay.co.uk ebay.com.au ebayimg.com ebaystatic.com ebay-kleinanzeigen.de ebayinc.com ebaydesc.com ebayadservices.com ebay-us.com', alone: 'ebay' },
	{ name: 'Booking.com', at: 'booking.com', also: 'booking.cn bookingholdings.com', words: 'bookingcom', alone: 'booking', not: 'bookings securebooking' },
	{ name: 'DHL', at: 'dhl.com', also: 'dhl.* dhl.co.uk dhl.co.in dhlecommerce.com dhlparcel.nl dhlexpress.com', alone: 'dhl' },
	{ name: 'FedEx', at: 'fedex.com', also: 'fedex.in', words: 'fedex' },
	{ name: 'USPS', at: 'usps.com', also: 'usps.gov', words: 'usps' },
	{ name: 'UPS', at: 'ups.com', also: 'ups.*', words: 'upsdelivery upstracking upsparcel upspackage' },
	{ name: 'DPD', at: 'dpd.com', also: 'dpd.* dpd.co.uk dpdgroup.com', alone: 'dpd' },
	{ name: 'Royal Mail', at: 'royalmail.com', also: 'royalmail.co.uk', words: 'royalmail' },
	{ name: 'La Poste', at: 'laposte.fr', also: 'laposte.net laposte.com colissimo.fr chronopost.fr chronopost.com', words: 'laposte colissimo chronopost', not: 'lacoste' },
	{ name: 'Poste Italiane', at: 'poste.it', also: 'posteitaliane.it postepay.it', words: 'posteitaliane postepay', alone: 'poste', not: 'posteo posti posten postie posta postex paste poster poste.dz' },
	{ name: 'Correos', at: 'correos.es', also: 'correosexpress.com', alone: 'correos', not: 'correios' },
	{ name: 'Correios', at: 'correios.com.br', alone: 'correios', not: 'correos' },
	{ name: 'InPost', at: 'inpost.pl', also: 'inpost.* inpost.co.uk', alone: 'inpost', not: 'ilpost ipost' },
	{ name: 'Allegro', at: 'allegro.pl', also: 'allegro.* allegro.com allegrolokalnie.pl', words: 'allegrolokalnie', alone: 'allegro', not: 'allegrologin.com' },
	{ name: 'Coinbase', at: 'coinbase.com', words: 'coinbase' },
	{ name: 'Binance', at: 'binance.com', also: 'binance.us binance.org binance.vision', words: 'binance' },
	{ name: 'MetaMask', at: 'metamask.io', also: 'metamask.com', words: 'metamask' },
	{ name: 'Ledger', at: 'ledger.com', also: 'ledger.fr ledgerwallet.com', words: 'ledgerlive ledgerwallet', alone: 'ledger', not: 'securityledger.com' },
	{ name: 'Trezor', at: 'trezor.io', words: 'trezor' },
	{ name: 'Trust Wallet', at: 'trustwallet.com', words: 'trustwallet' },
	{ name: 'Airbnb', at: 'airbnb.com', also: 'airbnb.* airbnb.co.in airbnb.co.uk airbnb.com.au airbnb.com.br airbnb.co.kr', words: 'airbnb' },
	{ name: 'WeTransfer', at: 'wetransfer.com', also: 'we.tl wetransfer.net', words: 'wetransfer' },
	{ name: 'TikTok', at: 'tiktok.com', also: 'tiktokv.com tiktokshop.com', words: 'tiktok' },
	{ name: 'Snapchat', at: 'snapchat.com', also: 'snap.com', words: 'snapchat' },
	{ name: 'Free Fire (Garena)', at: 'garena.com', also: 'freefiremobile.com garena.* garena.co.th garena.co.id', words: 'freefire garena', not: 'gardena' },
	{ name: 'Evri (Hermes)', at: 'evri.com', also: 'myhermes.co.uk myhermes.de', words: 'myhermes', alone: 'evri' },
	{ name: 'Spotify', at: 'spotify.com', also: 'spotifycdn.com spoti.fi spotify.link spotify.net spotify.dev', words: 'spotify' },
	{ name: 'Roblox', at: 'roblox.com', also: 'roblox.cn robloxlabs.com roblox.co.uk roblox.net', words: 'roblox' },
	{ name: 'Yahoo', at: 'yahoo.com', also: 'yahoo.* yahoo.co.jp yahoo.co.in yahoo.co.uk yahooapis.com yahooinc.com yahoo.net yahoo.co.id yahoodns.net yahooapis.jp yahoosandbox.net', words: 'yahoo' },
	{ name: 'GitHub', at: 'github.com', also: 'github.io githubusercontent.com githubassets.com github.dev githubapp.com github.blog githubcopilot.com githubstatus.com', words: 'github' },
	{ name: 'American Express', at: 'americanexpress.com', also: 'americanexpress.bank.in', words: 'americanexpress', alone: 'amex' },
	{ name: 'HSBC', at: 'hsbc.com', also: 'hsbc.* hsbc.bank.in hsbc.co.in hsbc.co.uk hsbc.com.hk hsbc.com.cn hsbcnet.com hsbc.com.mx', words: 'hsbc' },
	{ name: 'Citi', at: 'citi.com', also: 'citibank.* citibank.com citibank.com.sg citibank.com.hk citibank.com.br citibankonline.com', words: 'citibank', not: 'citicbank' },
	{ name: 'Chase', at: 'chase.com', also: 'chase.co.uk jpmorganchase.com', words: 'chasebank chaseonline', alone: 'chase', not: 'case chasse chasa chaste' },
	{ name: 'Wells Fargo', at: 'wellsfargo.com', also: 'wellsfargoadvisors.com wf.com', words: 'wellsfargo' },
	{ name: 'Bank of America', at: 'bankofamerica.com', also: 'bofa.com', words: 'bankofamerica' }
];

export const knownSites: readonly KnownSite[] = [...banks, ...payments, ...government, ...everyday, ...international];

/** Services that only make links short. Where one leads can't be seen from the link. */
export const shorteners = new Set(
	`bit.ly bitly.com j.mp tinyurl.com is.gd v.gd t.co ow.ly buff.ly cutt.ly rb.gy rebrand.ly shorturl.at shorturl.gg tiny.cc t.ly
	goo.gl bl.ink s.id u.to clck.ru gg.gg soo.gd qr.ae lnkd.in dub.sh dub.co short.gy shorte.st adf.ly t2m.io n9.cl kutt.it
	urlz.fr l.ead.me qrco.de qr1.be me-qr.com q-r.to ln.run tinu.be 1url.cz surl.li surl.lu linkr.it vk.cc rotf.lol shrtco.de
	tny.im x.gd x.co tiny.one tinylink.net han.gl url.kr me2.do bitly.ws bit.do chilp.it cli.gs snip.ly snipurl.com budurl.com
	zpr.io trib.al dlvr.it ift.tt fb.me amzn.to spoti.fi shorter.me lstu.fr 2no.co hyperurl.co smarturl.it
	firsturl.de ouo.io shorturl.asia urlshort.app urls.fr short-link.me link.sbs page.link app.link onelink.me sg-link.co kn.gs
	1kx.in gmy.su i8.ae cutit.org linko.page short.io 3.ly b.link did.li tinyurl.is heylink.me l.linklyhq.com shortlink.de`.split(/\s+/)
);

/** Where anybody can put up a page, a form or a file. Most such services are in the Public Suffix List, and so needn't be here. */
export const openHosts = new Set(
	`sites.google.com docs.google.com forms.gle script.google.com drive.google.com forms.office.com forms.microsoft.com
	form.jotform.com jotform.com typeform.com telegra.ph linktr.ee canva.com notion.so ipfs.io dweb.link tally.so
	formstack.com surveymonkey.com airtable.com evernote.com onedrive.live.com 1drv.ms sharepoint.com dropboxusercontent.com
	dropbox.com/s dropbox.com/sh dropbox.com/scl dropbox.com/l dropbox.com/t dropbox.com/request`.split(/\s+/)
);

/** What false addresses are often made of, to sound official: 40 times as common among reported links as among the 100,000 most visited sites. */
export const officialWords = new Set(
	`login signin logon verify verification verified secure security account accounts update kyc support helpdesk helpline customercare refund reward rewards
	cashback claim unlock suspended blocked alert alerts confirm confirmation validate authentication auth billing netbanking ebanking recovery restore
	activate activation reactivate challan tracking redelivery fastag subsidy`.split(/\s+/)
);

/**
 * Endings that are at least ten times as common among 20,651 reported domains (Phishing.Database, OpenPhish and URLhaus) as among the million
 * most visited ones (Tranco), counted on 2 January 2027.
 */
export const cheapEndings = new Set('tk gq cf ml ga xin my.id biz.id qpon bond bar boats casa top hair icu cfd life monster vip'.split(' '));
