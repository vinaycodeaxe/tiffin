/** Practice passages written for Tiffin. They are content to type, not interface text, so they aren't translated. */
export type PassageLanguage = 'en' | 'hi';

export const PASSAGES: Record<PassageLanguage, { name: string; text: string }[]> = {
	en: [
		{
			name: 'Morning at the bus stop',
			text: 'The first bus leaves at six, long before the tea stall has boiled its second kettle. A few regular passengers stand under the neem tree and talk about the weather, because it is the one subject that never starts an argument. The conductor knows most of them by their bags. He remembers who gets down at the mill, who goes on to the college, and who will fall asleep before the second bridge. When the road is clear the driver hums old songs and taps the wheel with one finger. When it is not, he says nothing at all. By the time the sun is above the water tank, the bus is full, the windows are open, and the day has properly begun.'
		},
		{
			name: 'A garden on the roof',
			text: 'Meera started her garden with two cracked buckets and a packet of coriander seeds. The roof was hot, the water had to be carried up three floors, and her brother was sure that nothing would grow there except dust. She did not argue with him. She mixed dry leaves into the soil, kept the buckets in the shade of the tank, and watered them slowly every evening. In ten days there was a thin green line in each bucket. In a month there was enough coriander for the whole building. Now there are tomatoes along the wall, a lemon tree in an old drum, and a small chair where her brother sits and tells visitors that the garden was his idea.'
		},
		{
			name: 'The library after rain',
			text: 'Rain came through the library roof on a Sunday, when nobody was there to notice it. On Monday morning the librarian found a shallow pool beside the history shelves and a row of damp maps curling at the edges. She did not panic. She opened every window, spread the maps between sheets of plain paper, and asked the first three readers of the day to help her move the lower books. By noon there were twenty people in the room, passing old volumes from hand to hand in a long and careful line. Only four books were lost. The maps dried flat, the roof was mended within the week, and several of those readers still come back on Mondays to ask if anything needs lifting.'
		},
		{
			name: 'How to read a river',
			text: 'A river tells you a great deal if you stand still and look at it. Smooth water is often deep, while a noisy stretch is usually shallow and full of stones. Dark patches may be weeds, or they may be holes where the current has cut into the bed. Foam collects where the flow turns back on itself, and that is where leaves and lost sandals end up. People who fish learn these signs early, and so do the children who cross on foot to reach their school. They never guess. They watch the surface, test each step with a stick, and wait if the colour has changed since morning. Patience is slower than courage, but it keeps your books dry.'
		},
		{
			name: 'A small repair shop',
			text: 'The repair shop is hardly wider than its own door, yet people bring it radios, fans, torches, mixers and once a talking doll. Yusuf sits in the middle with a lamp, a magnifying glass and forty small drawers that have no labels. He says that labels are for people who forget. First he listens to the machine, then he listens to the owner, and only after that does he pick up a screwdriver. Most faults are simple: a loose wire, a tired switch, a little dust in the wrong place. He charges less for those and explains them carefully, so that the same thing need not be paid for twice. It is not the best way to get rich, he admits, but it is a very good way to be busy.'
		},
		{
			name: 'Night train to the coast',
			text: 'After midnight the train grows quiet, and small sounds take over. A water bottle rolls under a seat and comes back again on the next curve. Somebody turns a page. At a station with only one lamp, a man walks along the platform selling tea to people who are mostly asleep, and he calls out softly, as if he does not really want to wake them. Then the wheels begin once more, slow at first, then steady, until the whole coach rocks like a boat. Near dawn the air changes. It smells of salt and wet rope, and children climb down from the upper berths to press their faces against the glass. Someone sees a grey line beyond the palms and shouts that it is the sea.'
		}
	],
	hi: [
		{
			name: 'सुबह की चाय',
			text: 'सुबह की पहली चाय हमेशा दादी बनाती थीं। वे सूरज निकलने से पहले उठ जातीं, आँगन में झाड़ू लगातीं और फिर धीमी आँच पर पानी चढ़ा देतीं। अदरक कूटने की आवाज़ से घर की नींद टूटती थी। दादी कहती थीं कि चाय जल्दी में नहीं बनती, क्योंकि पत्ती को भी अपना रंग छोड़ने में समय लगता है। हम बच्चे दूध के गिलास लेकर उनके पास बैठ जाते और रात के सपने सुनाते। वे हर सपने का कोई न कोई मज़ेदार मतलब निकाल देतीं। अब रसोई बदल गई है और गैस का चूल्हा तेज़ है, लेकिन जब भी अदरक की महक आती है, लगता है कि आँगन में कोई झाड़ू लगा रहा है।'
		},
		{
			name: 'गाँव का तालाब',
			text: 'हमारे गाँव का तालाब बहुत पुराना है। कहते हैं कि अकाल के एक साल में इसे पूरे गाँव ने मिलकर खोदा था। किसी ने मिट्टी ढोई, किसी ने पत्थर लगाए और किसी ने काम करने वालों के लिए खाना बनाया। कुछ साल पहले तालाब सूखने लगा तो लोगों को चिंता हुई। पंचायत ने सबको बुलाया और तय किया कि हर रविवार दो घंटे सफ़ाई होगी। पहले हफ़्ते सिर्फ़ सात लोग आए, अगले हफ़्ते सत्तर। नालियाँ साफ़ हुईं, किनारे पर पेड़ लगे और बरसात का पानी फिर से रुकने लगा। अब शाम को वहाँ बच्चे खेलते हैं, बुज़ुर्ग बैठते हैं और सर्दियों में दूर देश के पक्षी भी उतरते हैं।'
		},
		{
			name: 'रेल का सफ़र',
			text: 'रेल के सफ़र में सबसे अच्छी जगह खिड़की के पास होती है। वहाँ से खेत, नदियाँ, छोटे स्टेशन और हाथ हिलाते बच्चे एक के बाद एक गुज़रते जाते हैं। डिब्बे के भीतर भी एक छोटी दुनिया बस जाती है। कोई पूरियाँ निकालता है, कोई अख़बार बाँटता है और कोई अपने बेटे की नौकरी की बात करता है। थोड़ी देर पहले जो लोग अजनबी थे, वे एक-दूसरे का सामान देखने लगते हैं। रात होते ही बातें धीमी हो जाती हैं और पहियों की आवाज़ लोरी जैसी लगती है। सुबह जब मंज़िल आती है तो सब जल्दी में उतर जाते हैं, पर जाते-जाते कोई न कोई पीछे मुड़कर ज़रूर देखता है।'
		},
		{
			name: 'पुरानी किताबों की दुकान',
			text: 'बाज़ार के आख़िरी मोड़ पर पुरानी किताबों की एक दुकान है। बाहर से वह इतनी छोटी लगती है कि लोग अक्सर आगे निकल जाते हैं। अंदर जाने पर पता चलता है कि किताबें फ़र्श से छत तक रखी हैं और बीच में बस एक आदमी के चलने की जगह है। दुकानदार को हर किताब का पता याद रहता है। वह पूछता है कि आपको क्या पसंद है, फिर थोड़ी देर सोचकर किसी कोने से एक किताब निकाल लाता है। कई किताबों में पुराने पाठकों के निशान मिलते हैं, जैसे सूखा हुआ फूल, बस का टिकट या हाशिए में लिखा कोई सवाल। शायद इसीलिए वहाँ से ख़रीदी हुई किताब कभी अकेली नहीं लगती।'
		},
		{
			name: 'बारिश और छाता',
			text: 'उस दिन सुबह आसमान बिल्कुल साफ़ था, इसलिए रवि ने छाता घर पर ही छोड़ दिया। दोपहर तक हवा बदल गई और दफ़्तर से निकलते समय मूसलाधार बारिश होने लगी। वह एक दुकान के छज्जे के नीचे खड़ा हो गया, जहाँ पहले से दस लोग बारिश रुकने का इंतज़ार कर रहे थे। पास में एक लड़की पुराना काला छाता लिए खड़ी थी। उसने कहा कि छाता बड़ा है और रास्ता भी एक ही है। दोनों स्टेशन तक साथ चले और पूरे रास्ते यही बात करते रहे कि मौसम पर भरोसा करना ठीक नहीं। अगले दिन धूप निकली थी, फिर भी रवि अपने साथ दो छाते लेकर गया।'
		},
		{
			name: 'पहाड़ का स्कूल',
			text: 'पहाड़ के ऊपर एक छोटा स्कूल है, जहाँ पहुँचने के लिए दो सौ सीढ़ियाँ चढ़नी पड़ती हैं। बच्चे इन सीढ़ियों को गिनते हुए आते हैं और इसी खेल में पहाड़े भी याद कर लेते हैं। सर्दियों में जब कक्षा के अंदर ठंड लगती है, तब अध्यापिका सबको धूप में बैठाकर पढ़ाती हैं। सामने बर्फ़ से ढकी चोटियाँ दिखती हैं और नीचे घाटी में नदी चमकती है। एक बार किसी बच्चे ने पूछा कि नदी कहाँ जाती है। अध्यापिका ने नक्शा खोला और सबने मिलकर उँगली से नदी का पूरा रास्ता देखा। उस दिन भूगोल का पाठ इतना लंबा चला कि छुट्टी की घंटी किसी को सुनाई ही नहीं दी।'
		}
	]
};
