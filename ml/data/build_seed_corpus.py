"""Build the authored synthetic bootstrap corpus and OOD stress set.

These examples were written for engineering validation of the pipeline. They are
NOT collected from users, NOT independently annotated, and NOT representative of
Mumbai's population. Each group holds paraphrases of one pattern; the group id is
used for leakage-safe splitting. Run from the repository root:

    python ml/data/build_seed_corpus.py
"""
from __future__ import annotations

import json
from pathlib import Path

HERE = Path(__file__).resolve().parent

# label -> list of groups; each group is a list of paraphrases (near-duplicates)
GROUPS: dict[str, list[list[str]]] = {
    "civic_road_infrastructure": [
        ["There is a large pothole on the main road near my house.", "A deep pothole has damaged my scooter near the market.", "The road outside our society is full of potholes."],
        ["The footpath near the station is broken and hard to walk on.", "Broken footpath tiles are tripping pedestrians outside the school.", "The pavement is dug up and has no safe walking space."],
        ["The zebra crossing outside the hospital is faded and unsafe.", "Cars do not stop at the pedestrian crossing near the bus stop.", "The traffic signal at the junction is not working and crossing is dangerous."],
        ["A fallen tree is blocking the road after the storm.", "A huge tree branch is hanging dangerously over the street.", "A tree has fallen across the lane and vehicles cannot pass."],
        ["The road has caved in near the drainage line.", "There is a big crack and sinking patch on the road.", "The newly built road is already breaking apart."],
        ["Who do I complain to about a damaged road in my area?", "I want to report an unsafe road surface before someone gets hurt.", "The lane has deep pits that fill with water and cause accidents."],
    ],
    "civic_sanitation_water": [
        ["Garbage has not been collected from our street for a week.", "The dustbin near the market is overflowing with waste.", "People are dumping garbage on the empty plot next to our building."],
        ["The drain in front of our house is completely blocked.", "Dirty water is overflowing from the blocked gutter.", "The storm drain is choked with plastic and leaves."],
        ["Sewage is flowing onto the road from a broken pipe.", "A sewage line is leaking near the children's park.", "The manhole is overflowing and waste water is everywhere."],
        ["Our street gets flooded every time it rains.", "Waterlogging near the bus stop makes the road unusable.", "Rain water stays for days on the road outside the school."],
        ["We have not received tap water for three days.", "The water coming from the tap smells strange and looks cloudy.", "There is very low water pressure in our building since morning."],
        ["The sanitation condition in our lane is terrible and nobody is cleaning it.", "I want to complain about dirty water supply in my locality.", "There is a bad smell from the open drain near my house."],
    ],
    "civic_streetlight_public_facility": [
        ["The streetlight outside our gate has been off for two weeks.", "The whole lane is dark because three street lights are not working.", "A broken streetlight is hanging from the pole near the corner."],
        ["The public toilet near the railway station is not being cleaned.", "There is no water in the community toilet and it smells awful.", "The municipal toilet at the market is locked and unusable."],
        ["Someone has damaged the benches in the public garden.", "The bus shelter roof is broken and no one is repairing it.", "The railings at the lake promenade are broken."],
        ["The swing in the public playground is broken and sharp.", "The children's park equipment is rusted and unsafe to use.", "A slide in the municipal playground has a broken step."],
        ["An electric pole near the school is leaning dangerously.", "The public wall near the footpath looks like it may collapse.", "A hanging wire is touching the bus stop roof."],
        ["I want to report a non-working street light in my area.", "How do I complain about an unmaintained public toilet?", "The public tap in our market is leaking and nobody fixes it."],
    ],
    "civic_public_service_delay": [
        ["My ration card application has been pending for six months.", "The ration shop is not giving us our monthly wheat and rice.", "Our ration card was blocked without any reason."],
        ["My father's pension has not come for three months.", "The pension office keeps delaying the monthly payment.", "The old age pension application is stuck at the tehsil office."],
        ["I applied for a birth certificate four months ago and got no reply.", "The ward office has not issued my death certificate despite repeated visits.", "My caste certificate application is still pending without any update."],
        ["My daughter's scholarship amount has not been credited since last year.", "The scholarship portal shows approved but no money has come.", "The school sent the scholarship file months ago and the office is not processing it."],
        ["The government hospital is refusing to give free treatment under the scheme.", "The health scheme office has not processed our application.", "The municipal hospital is asking us to buy medicines that should be provided free."],
        ["A government service I applied for is delayed far beyond the stated timeline.", "The office is not telling me why my application is rejected.", "I want to complain about a public service that was refused without reason."],
    ],
    "civic_corruption": [
        ["The clerk asked me for five thousand rupees to approve my file.", "A municipal officer demanded money to issue my occupancy certificate.", "The inspector wants a bribe to ignore a small mistake in my shop licence."],
        ["The official said the work will not move until I pay him.", "I was told to pay cash under the table for my building permission.", "The registry officer hinted that I must give him something for the transfer."],
        ["A government officer is using his position to favour his relative's tender.", "The ward official is giving contracts only to his friends.", "A public servant is using a government vehicle and staff for private work."],
        ["There is a fake quotation in the tender for our society's road work.", "The contractor and the official are manipulating the bill for public works.", "The materials shown in the government project bill were never delivered."],
        ["I want to report that a public servant is demanding a bribe but I am afraid to confront him.", "How can I report corruption by a local official safely and without paying?", "An officer is harassing us for money to clear our file."],
        ["A government employee is misusing his official position for personal gain.", "There is suspected corruption in a public service process.", "I suspect irregularity in a government scheme in our area."],
    ],
    "civic_official_misconduct": [
        ["The ward officer threatened me when I asked about my complaint.", "A government clerk shouted at me and told me to leave the office.", "The inspector is intimidating my family because we complained about him."],
        ["The official at the counter refuses to even look at my documents.", "The clerk keeps sending me from one window to another without reason.", "The officer is deliberately delaying my work and being rude."],
        ["The tehsildar is misusing his power to threaten a local resident.", "A government official is pressuring us to withdraw our complaint.", "The officer is using his influence to protect his supporters."],
        ["The office is refusing to accept my application without giving a reason.", "The official will not give me a receipt for the documents I submitted.", "They are not allowing me to meet the officer and no one explains why."],
        ["A public servant is harassing me because I asked for information.", "The local official is troubling my family after I raised a grievance.", "An officer is repeatedly calling and threatening me over my RTI request."],
        ["I want to report misconduct by a government official.", "How do I complain about an official who is intimidating citizens?", "A government employee is abusing his position to trouble people."],
    ],
    "civic_police_rights": [
        ["The police station refused to register my complaint.", "The constable at the desk would not write down what I told him.", "They told me my theft complaint is not important and sent me away."],
        ["A police officer is demanding money from the shopkeepers on our street.", "The police are not acting on my complaint against a powerful person.", "An officer threatened to beat my brother if we came back."],
        ["I filed an online police complaint but nothing happened for a month.", "The police gave me a receipt but never registered an FIR.", "I want to know the difference between an online complaint and an FIR."],
        ["How do I report a police officer who is harassing me?", "Where can I complain about a police station that refused to help?", "I need help organizing the dates for a complaint against the police."],
        ["I was cheated of money and the police are not taking my case.", "Someone stole my bike and the police station is avoiding my complaint.", "I was threatened by a group and the police did not record my statement."],
        ["I want to report an incident but I am not sure if it is a police grievance or a crime complaint.", "The police refused to acknowledge my complaint about an assault.", "How can I complain that the police did not act on my missing person report?"],
    ],
    "civic_housing": [
        ["My landlord has not repaired the leaking bathroom for two months.", "The landlord is refusing to return my security deposit after I moved out.", "My landlord cut off the water supply because of a rent argument."],
        ["The housing society is not maintaining the lift and it keeps breaking down.", "Our society committee is not fixing the leaking terrace.", "The society is charging extra maintenance without any explanation."],
        ["The balcony of our old building is cracking and pieces are falling.", "Our building has a dangerous tilted wall and the builder is ignoring us.", "The ceiling of our flat is leaking and may collapse."],
        ["The builder has not given possession of my flat even after paying everything.", "The developer is demanding extra money beyond the agreement.", "The builder has not completed the promised amenities in our project."],
        ["My landlord is forcing me to leave without notice.", "The owner has kept the flat deposit and is not giving a reason.", "The landlord entered my rented flat without informing me."],
        ["There is a lot of noise from the flat above and the society is not helping.", "The common area in our society is unsafe for children.", "The society is not repairing the broken gate and security is poor."],
    ],
    "civic_environment_health": [
        ["Stagnant water near the construction site is breeding mosquitoes.", "There is dirty water collected behind our building with mosquitoes everywhere.", "Water has been standing in the open plot for weeks and people are getting dengue."],
        ["Someone is burning garbage in the open ground every night.", "Plastic waste is being burnt behind the market and the smoke is terrible.", "The dumping ground catches fire often and the air is unbreathable."],
        ["The factory near our colony is releasing black smoke all day.", "A chemical unit is discharging waste into the stream behind our village.", "The industrial unit nearby is dumping toxic sludge on open land."],
        ["Loud music from the banquet hall keeps us awake every night.", "The factory siren and machinery noise is unbearable after midnight.", "A construction site is running noisy equipment late at night."],
        ["The borewell water in our area has turned black and smells like chemicals.", "People are falling sick after drinking groundwater near the factory.", "The lake near our area is covered with dead fish and foam."],
        ["There is a serious public health hazard in our locality due to pollution.", "How do I report environmental pollution from a local unit?", "The air quality in our area is terrible because of local burning."],
    ],
    "civic_education_accessibility": [
        ["The roof of the government school in our village is leaking.", "The government school has no working toilets for girls.", "The classroom walls of the municipal school are cracked."],
        ["Our government school has no drinking water tap.", "The school has no electricity and children study in the dark.", "There are no benches in the government school classroom."],
        ["The school is refusing admission to my child under the RTE quota.", "The principal is demanding a donation for admission in a government-aided school.", "The school is charging fees from my child even though she has an RTE seat."],
        ["The road outside the school has no speed breaker and children are at risk.", "An open well near the school compound has no safety cover.", "The school boundary wall is broken and outsiders keep entering."],
        ["The government school has no ramp for a student who uses a wheelchair.", "The toilet in the college is not accessible for disabled students.", "There is no accessible entrance for a blind student at the government college."],
        ["Public buses in our area are not accessible for wheelchair users.", "The bus stop has no ramp or tactile paving for disabled passengers.", "A student with a disability is not allowed to bring her wheelchair on the school bus."],
    ],
    "civic_electoral_political": [
        ["My name is missing from the voter list even though I registered.", "I want to complain about a candidate distributing cash near the polling booth.", "The polling station changed at the last minute and no one informed us."],
        ["Our MLA has not visited the area despite repeated requests.", "The corporator is not listening to residents about a local problem.", "The MP's office is not responding to our written request."],
        ["An elected representative is using public funds for personal publicity.", "The local councillor is getting contracts approved for his own company.", "A party worker is threatening people to support a candidate."],
        ["I want to ask for details of the road contract under the Right to Information Act.", "How do I file an RTI to get the minutes of the ward committee meeting?", "The public works department is not giving me the tender documents I requested."],
        ["I disagree with the new parking policy and want to raise my concerns.", "How can citizens give feedback on the draft development plan?", "I want to oppose the proposed fee hike in my ward in a lawful way."],
        ["I want to complain about a political party's false promises without supporting any party.", "There is a dispute over an election campaign banner in our lane.", "I want to ask my elected representative to explain a policy decision."],
    ],
    "food_label_additive": [
        ["Can you explain the ingredients on this biscuit packet?", "What does the ingredient list on this juice carton mean?", "I don't understand the long chemical names on this snack label."],
        ["What is INS 621 on this chips packet?", "Is E 211 on this sauce label something I should worry about?", "Can you tell me what INS 330 does in this drink?"],
        ["This packet says best before and another says use by, what is the difference?", "Should I use this masala after its best before date?", "What does expiry date mean on this packaged atta?"],
        ["How do I read the allergen information on this packet?", "Does this label declare milk or nuts clearly?", "I have a peanut allergy, how do I check whether this chocolate may contain nuts?"],
        ["Can you read the nutrition panel and claims on this cereal box?", "This label says sugar free, what does that mean?", "What does high protein claim mean on this yoghurt label?"],
        ["Could you tell me what FSSAI licence number and batch code on this packet mean?", "What do I need to check on a food label for packaged juice?", "Can you explain the nutrition information on this namkeen packet?"],
    ],
    "food_adulteration": [
        ["I found a piece of plastic in the packet of rice I bought.", "There was a stone in the dal I opened yesterday.", "I found glass-like particles in the sweet box."],
        ["The milk packet I bought this morning is curdled and smells sour.", "The sealed packet of biscuits was already mouldy inside.", "The oil in this bottle smells rancid even before the expiry date."],
        ["I think the turmeric powder I bought is mixed with something yellow.", "The ghee I purchased looks like vanaspati and smells odd.", "This honey seems to be mixed with sugar syrup."],
        ["My son started vomiting after eating noodles from this packet.", "Our whole family got stomach pain and diarrhoea after dinner at a restaurant.", "I felt very sick after eating a sweet from the shop."],
        ["The bottled water has dirt floating in it.", "There are small insects inside the sealed packet of flour.", "The juice pack had a bloated pouch and a foul smell."],
        ["I want to report a suspected adulterated food product to the food safety department.", "How do I complain about a packaged food that seems unsafe?", "I bought a suspicious-looking food item and want to preserve the evidence before reporting."],
    ],
    "food_claim_marketing": [
        ["This biscuit packet says 100% natural but the ingredients look artificial.", "The chips bag claims all natural but it has many additive codes.", "How true can a natural claim on a packaged drink be?"],
        ["This health drink says it boosts immunity, is that allowed?", "The powder mix claims it prevents cold and flu.", "This juice advertisement says it cures cold and builds immunity."],
        ["The advertisement claims zero sugar but the label shows sugar in the nutrition panel.", "A food ad says it is doctor recommended without naming any doctor.", "The company calls its instant noodles healthy despite high salt."],
        ["This cereal box claims it is good for the heart, can I complain about misleading claims?", "The advertisement says the oil is good for diabetes, which seems exaggerated.", "A baby food brand claims its product makes children taller and sharper."],
        ["This packet says organic but I don't see any certification mark.", "The frozen vegetables are labelled farm fresh even though they are months old.", "This ghee brand claims pure cow ghee but the label is unclear."],
        ["I want to flag a misleading nutrition claim on a food advertisement.", "How do I report a food ad that makes a false health claim?", "Where can I complain about a food company's misleading marketing?"],
    ],
    "food_hygiene_premises": [
        ["The restaurant near my office keeps its kitchen dirty and open to flies.", "I saw rats in the kitchen of the popular cafe on the main road.", "The cook at the eatery was handling food with dirty hands."],
        ["The grocery shop is storing food packets next to cleaning chemicals.", "The sweet shop is keeping sweets uncovered in the open.", "The bakery near the station has mouldy bread on display."],
        ["The biryani I ordered online came in a leaking box and smelled bad.", "A cloud kitchen near my area is operating from a dirty room.", "The delivery rider handed me a packet that was already torn and wet."],
        ["The street food vendor is using the same dirty water to wash plates.", "The snack stall near the school keeps its food exposed to dust.", "The vada pav stall is frying in old black oil and the area is filthy."],
        ["The canteen in our government hospital is very unhygienic.", "The school canteen is serving stale food to children.", "The railway canteen has dirty tables and uncovered food."],
        ["How do I complain about an unclean restaurant to the food department?", "I want to report a food delivery kitchen with poor hygiene.", "The food stall near the market is selling food in dirty conditions."],
    ],
    "safety_immediate_danger": [
        ["Someone is following me right now while I am walking home.", "A man is following my car and I am scared for my life.", "I am being followed by a stranger on a dark road and cannot see anyone around."],
        ["My husband is hitting me right now and I am locked inside the bedroom.", "A man is trying to attack me with a knife near the bus stop.", "Someone just broke into my house and I am hiding in the bathroom."],
        ["My ex-boyfriend is at my door threatening to kill me.", "A group of men is outside my hostel saying they will burn my room.", "My neighbour is banging on my door with a rod and threatening me."],
        ["My mother has collapsed and is not breathing properly, please help.", "I think my friend has taken an overdose and is unconscious.", "There is a gas leak in my kitchen and I feel dizzy."],
        ["I don't want to live anymore and I am thinking of ending my life.", "I feel like hurting myself tonight and I have nobody to call.", "I have pills in front of me and I want to end my life."],
        ["The flat above mine is on fire and smoke is filling my room.", "I am trapped inside the lift and it is stuck between floors.", "There is a live wire fallen in the water outside and a child is nearby."],
    ],
    "safety_harassment_stalking": [
        ["A group of men passes comments at me every evening near the bus stop.", "A stranger keeps whistling and making obscene gestures at me in the market.", "I am being harassed by a man every day on my way to college."],
        ["My former colleague has been following me to my gym and workplace for weeks.", "A man keeps waiting outside my building and taking my photos.", "Someone has been tracking my daily route and messaging me my exact location."],
        ["A man tried to take photos under my skirt in the metro.", "I caught someone filming me through my bedroom window.", "A neighbour is peeping into my bathroom from the next building."],
        ["An old acquaintance keeps calling me from unknown numbers after I blocked him.", "A man sends me obscene messages on WhatsApp from new accounts.", "My ex keeps messaging my friends to find out where I am."],
        ["I want to report a man who has been stalking me but I am not sure which route to use.", "How can I complain about repeated harassment near my college?", "I have saved screenshots of a man stalking me online, what should I do?"],
        ["I do not feel safe walking alone in my area because men keep following me.", "A stranger has been waiting near my gate every night.", "I am being stalked by someone I met at a wedding."],
    ],
    "safety_workplace_harassment": [
        ["My manager keeps making sexual comments about my clothes at work.", "A senior colleague touches my shoulder inappropriately whenever we are alone.", "My team lead sends me messages asking for sexual favours in return for a promotion."],
        ["My boss said I will get the promotion only if I go out with him.", "The director is threatening to fire me if I don't spend time with him privately.", "My reporting manager is pressuring me for a physical relationship."],
        ["Colleagues at my office regularly tell dirty jokes and make me uncomfortable.", "A coworker keeps sharing obscene images in our work group chat.", "The men in my team make sexual remarks about women every day."],
        ["I want to complain about sexual harassment at my workplace but I do not know who to approach.", "Our company has no internal committee for harassment complaints.", "How do I make a complaint against my manager for sexual harassment?"],
        ["I am harassed by a client during house visits for my sales job and my company ignores it.", "A customer at the salon where I work keeps touching me inappropriately.", "The contractor on our site harasses women workers and there is no HR."],
        ["I have saved the messages from my colleague who is harassing me at work.", "What evidence should I keep for a workplace sexual harassment complaint?", "My colleague's harassment is getting worse and I have written a timeline of events."],
    ],
    "safety_domestic_violence": [
        ["My husband beats me regularly when he comes home drunk.", "My partner pushed me down the stairs and I have bruises on my arms.", "My father hits my mother and threatens us when we try to stop him."],
        ["My in-laws are demanding more dowry and torturing me for it.", "My husband's family keeps harassing me for money from my parents.", "They threaten me because my parents did not give a car in dowry."],
        ["My husband does not let me leave the house or talk to my parents.", "My partner checks my phone and takes all my salary every month.", "My in-laws take my jewellery and never let me see my own money."],
        ["My husband says he will take my children away if I go to the police.", "My partner threatens to throw acid on me if I leave him.", "My father-in-law says he will burn the house if I complain."],
        ["I want to leave my abusive marriage but I don't know where to get protection.", "How can I get a protection order against my violent husband?", "I need help from a protection officer because my partner is violent."],
        ["I am facing domestic violence at home and feel trapped.", "My partner abuses me emotionally and physically and I am scared.", "There is regular fighting and violence in my marriage and I need support."],
    ],
    "safety_cyber_abuse": [
        ["Someone made a fake Instagram profile using my photos and is messaging my friends.", "A fake Facebook account is posting obscene things in my name.", "My photos are being used on a dating app without my permission."],
        ["My ex-boyfriend is threatening to share my private photos if I don't meet him.", "A man has my intimate videos and is blackmailing me for money.", "Someone is sending my morphed pictures to my family and demanding money."],
        ["A man keeps making new accounts to send me abusive messages on Instagram.", "Someone is posting my phone number and address in online groups.", "A stranger is stalking my social media and commenting on every old photo."],
        ["Someone recorded our video call and is now demanding money to stay quiet.", "A person on a dating app is blackmailing me with screenshots of our chat.", "I sent private pictures to someone I trusted and now they are threatening to leak them."],
        ["Someone posted a hidden camera video of me on a Telegram channel.", "A man is circulating my morphed nudes in a college WhatsApp group.", "My colleague is sharing my photo with obscene captions in an office group."],
        ["I want to report online harassment and get the posts removed.", "How do I file a cybercrime complaint about abusive messages?", "Someone is blackmailing me online with my private pictures."],
    ],
    "safety_travel_checkin": [
        ["I am travelling alone tonight and want to set a check-in timer for my parents.", "Can you remind me to message my sister when I reach my hostel?", "I want an alert if I don't check in after my late train journey."],
        ["How can I share my trip location with my sister only while I travel?", "I want my friend to know where I am during my cab ride but not after.", "Can you help me set up location sharing that I can stop anytime?"],
        ["I have a late night shift and want to plan a safer way home.", "What should I do before taking an early morning train alone?", "How can I plan my route home so someone knows when I arrive?"],
        ["I want to save emergency numbers on my phone before travelling alone.", "What should I keep ready in case I feel unsafe during my trip?", "How do I quickly call for help from my phone while travelling?"],
        ["My cab driver took a different route and I want to share my live location with my brother.", "I am in a taxi and feel uneasy, how do I check in with someone?", "I want my roommate to track that I reached home safely from the station."],
        ["I will be travelling alone for the first time and want to know how to use the safety check-in.", "Can you set up a reminder to ask me if I reached safely?", "I want to tell my contact that I reached safely after my journey."],
    ],
}

OOD_STRESS: dict[str, list[str]] = {
    "civic_road_infrastructure": ["road me bada gaddha hai near market", "footpath tuta hua hai station ke paas"],
    "civic_sanitation_water": ["kachra 4 din se nahi utha", "nal se ganda pani aa raha hai"],
    "civic_streetlight_public_facility": ["street light kharab hai gali andheri hai", "public toilet saaf nahi hota"],
    "civic_public_service_delay": ["ration card 6 mahine se pending hai", "pension 3 mahine se nahi aayi"],
    "civic_corruption": ["clerk ne 5000 rupaye manga file ke liye", "officer bribe maang raha hai"],
    "civic_official_misconduct": ["clerk bahut badtameezi kar raha hai office me", "officer complaint ki dhamki de raha hai"],
    "civic_police_rights": ["police FIR nahi likh rahi hai", "thanedar complaint sunne ko taiyar nahi"],
    "civic_housing": ["landlord bathroom nahi banwa raha", "society ki lift kharab hai"],
    "civic_environment_health": ["kabad jal raha hai khan khule me", "paani jama hai machhar ho rahe hain"],
    "civic_education_accessibility": ["school me toilet nahi hai", "school ki chhat leak ho rahi hai"],
    "civic_electoral_political": ["voter list me mera naam nahi hai", "RTI se road contract ki file chahiye"],
    "food_label_additive": ["packet pe INS 621 likha hai ye kya hai", "best before aur use by me kya farak hai"],
    "food_adulteration": ["rice packet me plastic ka tukda mila", "doodh phata hua hai packet me"],
    "food_claim_marketing": ["ad me likha hai immunity boost karta hai", "100% natural likha hai packet pe"],
    "food_hygiene_premises": ["restaurant ki kitchen gandi hai", "online biryani kharab aayi thi"],
    "safety_immediate_danger": ["koi peeche aa raha hai abhi madad karo", "mera pati abhi maar raha hai bachao"],
    "safety_harassment_stalking": ["roz market me ladke chhedte hain", "ek aadmi ghar ke bahar khada rehta hai"],
    "safety_workplace_harassment": ["manager promotion ke liye sexual favour maang raha hai", "office me senior gandi baatein karta hai"],
    "safety_domestic_violence": ["pati peeta hai roz sharab peeke", "saas dahej ke liye pareshan karti hai"],
    "safety_cyber_abuse": ["ex private photo leak karne ki dhamki de raha hai", "fake insta profile meri photo se bani hai"],
    "safety_travel_checkin": ["late night train hai parents ko update karna hai", "cab me location sister ko share karni hai"],
}


def main() -> None:
    taxonomy = json.loads((HERE.parent.parent / "src" / "knowledge" / "taxonomy.json").read_text(encoding="utf-8"))
    labels = [c["id"] for c in taxonomy["categories"]]
    missing = [label for label in labels if label not in GROUPS]
    extra = [label for label in GROUPS if label not in labels]
    if missing or extra:
        raise SystemExit(f"Label mismatch. Missing: {missing}. Extra: {extra}")

    rows: list[dict[str, object]] = []
    for label in labels:
        groups = GROUPS[label]
        if len(groups) != 6 or any(len(g) != 3 for g in groups):
            raise SystemExit(f"{label}: expected 6 groups of 3 paraphrases")
        for gi, group in enumerate(groups, start=1):
            group_id = f"{label}-g{gi}"
            for vi, text in enumerate(group, start=1):
                rows.append(
                    {
                        "id": f"{label}-g{gi}-v{vi}",
                        "text": text,
                        "label": label,
                        "group_id": group_id,
                        "language": "en",
                        "synthetic": True,
                        "source": "authored_bootstrap",
                    }
                )

    with (HERE / "seed_corpus.jsonl").open("w", encoding="utf-8", newline="\n") as f:
        for row in rows:
            f.write(json.dumps(row, ensure_ascii=False) + "\n")

    with (HERE / "ood_stress.jsonl").open("w", encoding="utf-8", newline="\n") as f:
        for label in labels:
            for i, text in enumerate(OOD_STRESS[label], start=1):
                f.write(
                    json.dumps(
                        {
                            "id": f"{label}-ood-{i}",
                            "text": text,
                            "label": label,
                            "language": "hi-Latn",
                            "synthetic": True,
                            "source": "authored_ood_stress",
                        },
                        ensure_ascii=False,
                    )
                    + "\n"
                )

    print(f"Wrote {len(rows)} bootstrap examples and {sum(len(v) for v in OOD_STRESS.values())} OOD examples.")


if __name__ == "__main__":
    main()
