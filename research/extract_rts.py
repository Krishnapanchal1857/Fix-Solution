from pypdf import PdfReader
r = PdfReader("research/rts_act.pdf")
print("pages", len(r.pages))
text = "\n".join((p.extract_text() or "") for p in r.pages)
open("research/rts_act.txt","w",encoding="utf-8").write(text)
print(text[:1500])
