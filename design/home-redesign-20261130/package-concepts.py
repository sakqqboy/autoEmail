import json, shutil, struct, hashlib, zipfile
from pathlib import Path
from html.parser import HTMLParser
root=Path(__file__).resolve().parent
manifest=json.loads((root/"manifest.json").read_text(encoding="utf-8"))
checks=[]
for row in manifest["images"]:
    src=Path(row["source"])
    dst=root/row["file"]
    assert dst.resolve().is_relative_to(root)
    dst.parent.mkdir(parents=True,exist_ok=True)
    if dst.exists():
        assert dst.read_bytes()==src.read_bytes(), f"Destination exists with different data: {dst}"
    else:
        shutil.copy2(src,dst)
    blob=dst.read_bytes()
    assert blob[:8]==b"\x89PNG\r\n\x1a\n"
    width,height=struct.unpack(">II",blob[16:24])
    assert width>=1400 and height>=850
    checks.append({"id":row["id"],"file":row["file"],"width":width,"height":height,"bytes":len(blob),"sha256":hashlib.sha256(blob).hexdigest()})
assert len(checks)==10 and len({x["sha256"] for x in checks})==10
assert sum(x["id"].startswith("A") for x in checks)==5
assert sum(x["id"].startswith("B") for x in checks)==5
class ImageLinks(HTMLParser):
    def __init__(self):
        super().__init__(); self.images=[]
    def handle_starttag(self,tag,attrs):
        attrs=dict(attrs)
        if tag=="img" and attrs.get("src"): self.images.append(attrs["src"])
links=ImageLinks()
links.feed((root/"index.html").read_text(encoding="utf-8"))
assert len(links.images)==10
assert all((root/p).is_file() for p in links.images)
report={"checkedAt":"2026-11-30","imageCount":10,"setA":5,"setB":5,"allGalleryImagesExist":True,"images":checks,"review":"All final images visually reviewed from imagegen output. A3 recolored to original navy; A2 PC Setup subtitle corrected. AI concept images contain illustrative data. No application source changes or deployment."}
(root/"verification.json").write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding="utf-8")
archive=root/"TCF-Connect-Home-10-Concepts.zip"
with zipfile.ZipFile(archive,"w",compression=zipfile.ZIP_DEFLATED,compresslevel=6) as z:
    for row in checks: z.write(root/row["file"],row["file"])
    for name in ["index.html","concepts.json","manifest.json","verification.json"]:
        z.write(root/name,name)
with zipfile.ZipFile(archive) as z:
    assert z.testzip() is None
    assert sum(n.endswith(".png") for n in z.namelist())==10
print(json.dumps({"images":checks,"zip":str(archive),"zipBytes":archive.stat().st_size,"gallery":str(root/"index.html")},ensure_ascii=False,indent=2))

