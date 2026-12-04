import os
import re
import sqlite3
from openpyxl import load_workbook

EXCEL_PATH = "/home/ec2-user/inno-axon/ai-panel-demo/api/data/customer/customer_master.xlsx"
DB_PATH = "/home/ec2-user/inno-axon/ai-panel-demo/api/data/customer/customer_master.db"
TABLE_NAME = "customers"

# 🔥 핵심: 컬럼 매핑
COLUMN_MAPPING = {
    "고객ID": "customer_id",
    "성명": "name",
    "생년월일": "birth_date",
    "성별": "gender",
    "휴대폰": "phone",
    "이메일": "email",
    "시/도": "province",
    "시/군/구": "city",
    "결혼여부": "marital_status",
    "자녀수": "children_count",
    "차량소유여부": "has_vehicle",
    "차종/모델": "vehicle_model",
    "연식": "vehicle_year",
    "구매일자": "purchase_date",
    "취득가격(원)": "purchase_price",
    "구매여정단계": "journey_stage",
    "관심모델유형": "interest_model_type",
    "관심기능": "interest_features",
    "라이프이벤트": "life_event",
    "브랜드만족도(1-10)": "brand_score",
    "차량사용목적": "vehicle_usage",
    "선호채널": "preferred_channel",
    "SMS수신동의": "consent_sms",
    "이메일수신동의": "consent_email",
    "앱푸시수신동의": "consent_push",
    "카톡채널수신동의": "consent_kakao",
    "최근캠페인_오픈여부": "recent_open",
    "최근캠페인_클릭여부": "recent_click",
    "최근캠페인_전환여부": "recent_conversion",
    "견적신청횟수": "quote_count",
    "시승신청횟수": "testdrive_count",
    "구매상담횟수": "consult_count",
    "세그먼트태그": "segment_tag"
}


def normalize_column_name(name: str, used_names: set) -> str:
    if name in COLUMN_MAPPING:
        base = COLUMN_MAPPING[name]
    else:
        base = str(name).strip().lower()
        base = re.sub(r"[^\w]+", "_", base)
        base = re.sub(r"_+", "_", base).strip("_")

    if not base:
        base = "col"

    candidate = base
    counter = 1
    while candidate in used_names:
        counter += 1
        candidate = f"{base}_{counter}"

    used_names.add(candidate)
    return candidate


def main():
    print("Loading Excel...")
    wb = load_workbook(EXCEL_PATH, read_only=True, data_only=True)
    sheet = wb[wb.sheetnames[0]]

    rows = sheet.iter_rows(values_only=True)

    raw_headers = next(rows)

    used_names = set()
    columns = [normalize_column_name(h, used_names) for h in raw_headers]

    if os.path.exists(DB_PATH):
        os.remove(DB_PATH)

    conn = sqlite3.connect(DB_PATH)
    cur = conn.cursor()

    column_defs = ", ".join([f'"{col}" TEXT' for col in columns])

    cur.execute(f'''
    CREATE TABLE "{TABLE_NAME}" (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        {column_defs}
    )
    ''')

    insert_columns = ", ".join([f'"{col}"' for col in columns])
    placeholders = ", ".join(["?" for _ in columns])

    insert_sql = f'''
    INSERT INTO "{TABLE_NAME}" ({insert_columns})
    VALUES ({placeholders})
    '''

    def clean_row(row):
        return [str(v).strip() if v is not None else None for v in row]

    print("Inserting rows...")
    batch = []
    total = 0

    for row in rows:
        batch.append(clean_row(row))
        if len(batch) >= 1000:
            cur.executemany(insert_sql, batch)
            total += len(batch)
            batch.clear()

    if batch:
        cur.executemany(insert_sql, batch)
        total += len(batch)

    conn.commit()

    print(f"✅ Done: {total} rows inserted")
    print("Columns:", columns)

    conn.close()
    wb.close()


if __name__ == "__main__":
    main()
