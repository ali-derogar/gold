import re
from html.parser import HTMLParser
from typing import Annotated, Literal
from urllib.parse import parse_qsl, urlencode
from pydantic import AliasChoices, BaseModel, Field, StringConstraints, field_validator, model_validator
from .identity import normalize_email, normalize_username
from .pricing import calculate_jewelry_price

_DIGIT_TRANSLATION = str.maketrans('۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩', '01234567890123456789')
MAX_PRICE = 1_000_000_000
MAX_STORED_INTEGER = 2**63 - 1


def normalize_mobile(value: str) -> str:
    compact = re.sub(r'[\s-]+', '', value.translate(_DIGIT_TRANSLATION))
    return '0' + compact[3:] if compact.startswith('+98') else compact


class Phone(BaseModel):
    phone: str = Field(min_length=10, max_length=32)

    @field_validator('phone')
    @classmethod
    def normalize_phone(cls, v):
        v = normalize_mobile(v)
        if not re.fullmatch(r'09[0-9]{9}', v): raise ValueError('شماره موبایل معتبر نیست')
        return v


class VerifyOTP(Phone):
    code: str = Field(pattern=r'^\d{6}$')

    @field_validator('code',mode='before')
    @classmethod
    def normalize_code(cls,value):
        return value.translate(_DIGIT_TRANSLATION).strip() if isinstance(value,str) else value


class RegisterCustomer(VerifyOTP):
    name: str = Field(min_length=2, max_length=100)

    @field_validator('name', mode='before')
    @classmethod
    def trim_name(cls, value):
        return value.strip() if isinstance(value, str) else value


class PasswordLogin(BaseModel):
    identifier: str = Field(min_length=1, max_length=254, validation_alias=AliasChoices('identifier', 'username', 'email', 'phone'))
    password: str = Field(min_length=1, max_length=256)

    @field_validator('identifier', mode='before')
    @classmethod
    def normalize_identifier(cls, value):
        return value.strip().lower() if isinstance(value, str) else value


class AdminLogin(PasswordLogin):
    pass


class CredentialsInput(BaseModel):
    model_config = {'extra': 'forbid'}
    username: str = Field(default='', max_length=32)
    email: str = Field(default='', max_length=254)
    new_password: str = Field(default='', max_length=256)
    current_password: str = Field(default='', max_length=256)

    @field_validator('username')
    @classmethod
    def valid_username(cls, value): return normalize_username(value)

    @field_validator('email')
    @classmethod
    def valid_email(cls, value): return normalize_email(value)

    @model_validator(mode='after')
    def valid_credentials(self):
        if not self.username and not self.email:
            raise ValueError('حداقل نام کاربری یا ایمیل را وارد کنید.')
        if self.new_password and len(self.new_password) < 12:
            raise ValueError('رمز عبور جدید باید حداقل ۱۲ کاراکتر باشد.')
        return self


class PasswordResetInput(BaseModel):
    model_config = {'extra': 'forbid'}
    code: str = Field(pattern=r'^\d{6}$')
    new_password: str = Field(min_length=12, max_length=256)

    @field_validator('code', mode='before')
    @classmethod
    def normalize_code(cls, value):
        return value.translate(_DIGIT_TRANSLATION).strip() if isinstance(value, str) else value


MAX_VARIANT_STOCK = 100000


_PRODUCT_IMAGE_RE = re.compile(r'/(?:media/[a-zA-Z0-9_.-]+|api/media/[a-f0-9-]+/content)')
_PRODUCT_MODEL_RE = re.compile(r'/api/media/[a-f0-9-]+/content')


class VariantInput(BaseModel):
    model_config = {'extra': 'forbid'}

    id: str = Field(min_length=1, max_length=80, pattern=r'^[\w-]+$')
    size: str = Field(default='', max_length=60)
    weight_mg: int = Field(strict=True, gt=0, le=100_000_000)
    karat: int = Field(strict=True, ge=1, le=24)
    stock: int = Field(strict=True, ge=0, le=MAX_VARIANT_STOCK)

    @field_validator('size', mode='before')
    @classmethod
    def trim_size(cls, value):
        return value.strip() if isinstance(value, str) else value


class ProductInput(BaseModel):
    revision: int | None = Field(default=None, ge=0)
    name: str = Field(min_length=2, max_length=180)
    slug: str = Field(min_length=2, max_length=200, pattern=r'^[\w-]+$')
    sku: str = Field(min_length=1, max_length=80)
    category_id: str = Field(min_length=1, max_length=80)
    images: list[str] = Field(default_factory=list, max_length=12)
    studio_model_url: str | None = None
    description: str = Field(default='', max_length=20000)
    size_guide: str = Field(default='', max_length=5000)
    gold_price_per_gram: int = Field(strict=True, gt=0, le=MAX_PRICE)
    tax_percent: float = Field(ge=0, le=100, allow_inf_nan=False)
    labor_percent: float = Field(ge=0, le=100, allow_inf_nan=False)
    profit_percent: float = Field(ge=0, le=100, allow_inf_nan=False)
    vat_percent: float = Field(ge=0, le=100, allow_inf_nan=False)
    discount_percent: float = Field(ge=0, lt=100, allow_inf_nan=False)
    variants: list[VariantInput] = Field(min_length=1, max_length=200)
    active: bool = True
    featured: bool = False

    @field_validator('images')
    @classmethod
    def safe_images(cls, v):
        if any(not _PRODUCT_IMAGE_RE.fullmatch(x) for x in v):
            raise ValueError('از کتابخانه رسانه تصویر انتخاب کنید')
        return v

    @field_validator('studio_model_url')
    @classmethod
    def safe_studio_model_url(cls, value):
        if value and not _PRODUCT_MODEL_RE.fullmatch(value):
            raise ValueError('مدل سه‌بعدی را از کتابخانه رسانه انتخاب کنید')
        return value

    @model_validator(mode='after')
    def valid_variants(self):
        if len(set(x.id for x in self.variants)) != len(self.variants): raise ValueError('شناسه تنوع باید یکتا باشد')
        if len(set((x.size.casefold(), x.weight_mg, x.karat) for x in self.variants)) != len(self.variants):
            raise ValueError('ترکیب سایز، وزن و عیار باید یکتا باشد')
        for variant in self.variants:
            price, compare_price = calculate_jewelry_price(
                weight_mg=variant.weight_mg,
                karat=variant.karat,
                gold_price_per_gram=self.gold_price_per_gram,
                labor_percent=self.labor_percent,
                profit_percent=self.profit_percent,
                tax_percent=self.tax_percent,
                vat_percent=self.vat_percent,
                discount_percent=self.discount_percent,
            )
            if price < 1 or price > MAX_PRICE or compare_price > MAX_PRICE:
                raise ValueError('قیمت محاسبه‌شدهٔ یکی از گزینه‌ها خارج از بازهٔ مجاز است')
        return self


BulkProductId = Annotated[str, Field(min_length=1, max_length=100)]


class BulkProductChanges(BaseModel):
    model_config = {'extra': 'forbid'}
    category_id: str | None = Field(default=None, min_length=1, max_length=80)
    active: bool | None = Field(default=None, strict=True)

    @model_validator(mode='after')
    def require_changes(self):
        if not self.model_dump(exclude_none=True):
            raise ValueError('حداقل یک تغییر را مشخص کنید')
        return self


class BulkProductPreview(BaseModel):
    product_ids: list[BulkProductId] = Field(min_length=1, max_length=500)
    changes: BulkProductChanges

    @field_validator('product_ids')
    @classmethod
    def unique_products(cls, ids):
        if len(set(ids)) != len(ids):
            raise ValueError('محصول تکراری در انتخاب وجود دارد')
        return ids


class BulkProductTarget(BaseModel):
    id: BulkProductId
    revision: int | None = Field(ge=0, le=MAX_STORED_INTEGER - 1, strict=True)


class BulkProductSelection(BaseModel):
    products: list[BulkProductTarget] = Field(min_length=1, max_length=500)

    @field_validator('products')
    @classmethod
    def unique_products(cls, products):
        if len({product.id for product in products}) != len(products):
            raise ValueError('محصول تکراری در انتخاب وجود دارد')
        return products


class BulkProductUpdate(BulkProductSelection):
    changes: BulkProductChanges


_CATEGORY_SLUG_RE = re.compile(r'^[a-z0-9]+(?:-[a-z0-9]+)*$')


class CategoryInput(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    image: str = Field(default='', max_length=250)
    slug: str | None = Field(default=None, max_length=96)
    description: str | None = Field(default=None, max_length=500)
    parent_id: str | None = None
    is_active: bool = True

    @field_validator('name', 'slug', 'description', mode='before')
    @classmethod
    def trim_category_text(cls, value):
        return value.strip() if isinstance(value, str) else value

    @field_validator('name')
    @classmethod
    def nonblank_category_name(cls, value):
        if not value:
            raise ValueError('نام دسته‌بندی نمی‌تواند خالی باشد')
        return value

    @field_validator('slug')
    @classmethod
    def valid_category_slug(cls, value):
        if value is None or value == '':
            return None
        value = value.lower()
        if not _CATEGORY_SLUG_RE.fullmatch(value):
            raise ValueError('نامک باید با حروف انگلیسی کوچک، عدد و خط تیره باشد')
        return value

    @field_validator('image')
    @classmethod
    def safe_image(cls, v):
        if v and not re.fullmatch(r'/(?:media/[\w.-]+|api/media/[a-f0-9-]+/content)', v): raise ValueError('تصویر نامعتبر است')
        return v


class CategoryUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    image: str | None = Field(default=None, max_length=250)
    slug: str | None = Field(default=None, max_length=96)
    description: str | None = Field(default=None, max_length=500)
    parent_id: str | None = None
    is_active: bool = True

    @field_validator('name', 'slug', 'description', mode='before')
    @classmethod
    def trim_category_update_text(cls, value):
        return value.strip() if isinstance(value, str) else value

    @field_validator('name')
    @classmethod
    def nonblank_category_update_name(cls, value):
        if not value:
            raise ValueError('نام دسته‌بندی نمی‌تواند خالی باشد')
        return value

    @field_validator('slug')
    @classmethod
    def valid_category_update_slug(cls, value):
        if value is None or value == '':
            return value
        value = value.lower()
        if not _CATEGORY_SLUG_RE.fullmatch(value):
            raise ValueError('نامک باید با حروف انگلیسی کوچک، عدد و خط تیره باشد')
        return value

    @field_validator('image')
    @classmethod
    def safe_category_update_image(cls, value):
        if value is not None and value and not re.fullmatch(r'/(?:media/[\w.-]+|api/media/[a-f0-9-]+/content)', value):
            raise ValueError('تصویر نامعتبر است')
        return value


class CategoryReorder(BaseModel):
    parent_id: str | None = None
    ordered_ids: list[str] = Field(min_length=1, max_length=500)


class Address(BaseModel):
    name: str = Field(min_length=3, max_length=100)
    province: str = Field(min_length=2, max_length=60)
    city: str = Field(min_length=2, max_length=60)
    address: str = Field(min_length=10, max_length=600)
    postal_code: str = Field(pattern=r'^[0-9]{10}$')
    phone: str = Field(pattern=r'^09[0-9]{9}$')

    @field_validator('name','province','city','address',mode='before')
    @classmethod
    def trim_text(cls,value):
        return value.strip() if isinstance(value,str) else value

    @field_validator('phone', mode='before')
    @classmethod
    def normalize_phone(cls, value):
        return normalize_mobile(str(value))

    @field_validator('postal_code', mode='before')
    @classmethod
    def normalize_digits(cls, value):
        return str(value).translate(_DIGIT_TRANSLATION).strip()


class CartItem(BaseModel):
    model_config = {'extra': 'forbid'}
    product_id: str = Field(min_length=1, max_length=80)
    variant_id: str = Field(min_length=1, max_length=80)
    quantity: int = Field(strict=True, ge=1, le=MAX_VARIANT_STOCK)


class QuoteInput(BaseModel):
    items: list[CartItem] = Field(min_length=1, max_length=30)
    coupon: str = Field(default='', max_length=50)


CheckoutKey = Annotated[str, StringConstraints(min_length=16, max_length=80, pattern=r'^[\w-]+$')]


class CheckoutInput(QuoteInput):
    address: Address
    note: str = Field(default='', max_length=1000)
    idempotency_key: CheckoutKey
    save_address: bool = False
    expected_total: int | None = Field(default=None, strict=True, ge=0)


class CouponInput(BaseModel):
    code: str = Field(min_length=3, max_length=30, pattern=r'^[A-Za-z0-9_-]+$')
    percent: int = Field(ge=1, le=90)
    min_total: int = Field(default=0, ge=0, le=MAX_STORED_INTEGER)
    max_discount: int = Field(default=1000000, gt=0, le=MAX_STORED_INTEGER)
    usage_limit: int = Field(default=100, gt=0, le=MAX_STORED_INTEGER)
    active: bool = True
    expires_at: str | None = None

    @field_validator('code')
    @classmethod
    def uppercase(cls, v): return v.upper()


HOME_CONTENT_DEFAULTS = {
    'home_hero_kicker': 'گالری زرین · طلا و زیورآلات',
    'home_hero_title': 'زیباییِ طلا،',
    'home_hero_emphasis': 'انتخابِ شما',
    'home_hero_description': 'زیورآلات را به‌صورت تکی انتخاب کنید؛ سایز، وزن و قیمت هر گزینه را پیش از خرید ببینید.',
    'home_hero_primary_cta': 'مشاهدهٔ زیورآلات',
    'home_hero_secondary_cta': 'راهنمای خرید',
    'home_hero_index': 'ZARRIN / JEWELRY',
    'home_hero_note_title': 'خرید تکی طلا',
    'home_hero_note_subtitle': 'سایز و وزن دقیق',
    'home_hero_image_alt': 'انگشتر و زنجیر طلایی روی زمینهٔ عاجی',
    'home_ticker': 'گالری زرین ✳ طلا و زیورآلات',
    'home_categories_kicker': 'دسته‌بندی زیورآلات',
    'home_categories_title': 'قطعهٔ دلخواهتان را',
    'home_categories_emphasis': 'انتخاب کنید',
    'home_categories_cta': 'همهٔ محصولات',
    'home_category_ids': None,
    'home_arrivals_kicker': 'تازه به گالری اضافه شده',
    'home_arrivals_title': 'تازه‌رسیده‌ها',
    'home_arrivals_description': 'جدیدترین زیورآلات گالری زرین.',
    'home_arrivals_cta': 'همه تازه‌رسیده‌ها',
    'home_editorial_kicker': 'انتخابی برای ماندن',
    'home_editorial_title': 'زیباییِ ساده،',
    'home_editorial_emphasis': 'برای هر روز.',
    'home_editorial_description': 'مدل‌های طلا با گزینه‌های مشخص سایز، وزن و قیمت نهایی.',
    'home_editorial_cta': 'دیدن زیورآلات',
    'home_editorial_image_kickers': ['ZARRIN JEWELRY / 01', 'GOLD DETAILS / 02'],
    'home_editorial_image_titles': ['جزئیات درخشان', 'انتخاب شخصی شما'],
    'home_editorial_image_alts': ['زیورآلات طلای گالری زرین', 'جزئیات یک قطعه طلا'],
    'home_sale_kicker': 'پیشنهادهای فروشگاه',
    'home_sale_title': 'بیشترین',
    'home_sale_emphasis': 'تخفیف‌ها',
    'home_sale_cta': 'همه تخفیف‌ها',
    'home_sale_description': 'سایز، وزن و قیمت نهایی هر گزینه را در صفحهٔ محصول بررسی کنید.',
    'home_sale_product_cta': 'مشاهدهٔ محصول',
    'home_manifesto_kicker': 'راهنمای انتخاب',
    'home_manifesto_title': 'برای انتخاب سایز',
    'home_manifesto_emphasis': 'راهنمایی می‌خواهید؟',
    'home_manifesto_description': 'برای پرسش دربارهٔ اندازهٔ انگشتر یا مشخصات قطعه،\nبا گالری زرین در ارتباط باشید.',
    'home_manifesto_cta': 'تماس با فروشگاه',
    'home_promise_1_title': 'ارسال به سراسر ایران',
    'home_promise_1_description': 'هزینهٔ ارسال در سبد خرید محاسبه می‌شود',
    'home_promise_2_title': 'پرداخت اینترنتی',
    'home_promise_2_description': 'مشاهدهٔ مبلغ نهایی پیش از پرداخت',
    'home_promise_3_title': 'راهنمایی پیش از خرید',
    'home_promise_3_description': 'تماس با فروشگاه',
    'home_show_ticker': True,
    'home_show_categories': True,
    'home_show_arrivals': True,
    'home_show_editorial': True,
    'home_show_sales': True,
    'home_show_manifesto': True,
    'home_show_promises': True,
    'header_motto': 'ZARRIN / GOLD JEWELRY',
    'header_sale_cta': 'دیدن تخفیف‌ها',
    'footer_cta_kicker': 'گالری زرین · طلا و زیورآلات',
    'footer_cta_title': 'قطعهٔ دلخواهتان را',
    'footer_cta_emphasis': 'پیدا کنید.',
    'footer_cta_button': 'دیدن محصولات',
    'footer_marquee': 'ZARRIN ✳ ZARRIN ✳ ZARRIN ✳ ZARRIN ✳',
    'footer_products_heading': 'محصولات',
    'footer_guide_heading': 'راهنمای خرید',
    'footer_contact_heading': 'ارتباط با ما',
    'footer_copyright_label': 'فروشگاه طلا و زیورآلات زرین',
    'enamad_url': '',
}


class EnamadEmbedParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.href: str | None = None

    def handle_starttag(self, tag, attrs):
        if tag == 'a' and self.href is None:
            self.href = dict(attrs).get('href')


class StoreInput(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    announcement: str = Field(max_length=200)
    support_phone: str = Field(pattern=r'^09\d{9}$')
    address: str = Field(max_length=1000)
    shipping_fee: int = Field(ge=0, le=10000000)
    free_shipping_threshold: int = Field(ge=0, le=1000000000)
    about: str = Field(max_length=10000)
    hero_image: str
    editorial_images: list[str] = Field(default_factory=list, max_length=2)
    instagram: str = ''
    contact_heading: str = Field(default='ارتباط با zarrin', max_length=120)
    contact_intro: str = Field(default='برای پرسش دربارهٔ محصولات و سفارش‌ها با ما در ارتباط باش.', max_length=500)
    support_email: str = Field(default='', max_length=254)
    working_hours: str = Field(default='', max_length=500)
    map_url: str = Field(default='', max_length=500)
    map_latitude: float | None = Field(default=None, ge=-90, le=90)
    map_longitude: float | None = Field(default=None, ge=-180, le=180)
    logo: str = Field(default='', max_length=250)
    home_hero_kicker: str = Field(default=HOME_CONTENT_DEFAULTS['home_hero_kicker'], max_length=100)
    home_hero_title: str = Field(default=HOME_CONTENT_DEFAULTS['home_hero_title'], max_length=100)
    home_hero_emphasis: str = Field(default=HOME_CONTENT_DEFAULTS['home_hero_emphasis'], max_length=100)
    home_hero_description: str = Field(default=HOME_CONTENT_DEFAULTS['home_hero_description'], max_length=500)
    home_hero_primary_cta: str = Field(default=HOME_CONTENT_DEFAULTS['home_hero_primary_cta'], max_length=80)
    home_hero_secondary_cta: str = Field(default=HOME_CONTENT_DEFAULTS['home_hero_secondary_cta'], max_length=80)
    home_hero_index: str = Field(default=HOME_CONTENT_DEFAULTS['home_hero_index'], max_length=120)
    home_hero_note_title: str = Field(default=HOME_CONTENT_DEFAULTS['home_hero_note_title'], max_length=100)
    home_hero_note_subtitle: str = Field(default=HOME_CONTENT_DEFAULTS['home_hero_note_subtitle'], max_length=120)
    home_hero_image_alt: str = Field(default=HOME_CONTENT_DEFAULTS['home_hero_image_alt'], max_length=200)
    home_ticker: str = Field(default=HOME_CONTENT_DEFAULTS['home_ticker'], max_length=120)
    home_categories_kicker: str = Field(default=HOME_CONTENT_DEFAULTS['home_categories_kicker'], max_length=100)
    home_categories_title: str = Field(default=HOME_CONTENT_DEFAULTS['home_categories_title'], max_length=100)
    home_categories_emphasis: str = Field(default=HOME_CONTENT_DEFAULTS['home_categories_emphasis'], max_length=100)
    home_categories_cta: str = Field(default=HOME_CONTENT_DEFAULTS['home_categories_cta'], max_length=80)
    home_category_ids: list[Annotated[str, Field(min_length=1, max_length=80)]] | None = Field(default=None, max_length=3)
    home_arrivals_kicker: str = Field(default=HOME_CONTENT_DEFAULTS['home_arrivals_kicker'], max_length=100)
    home_arrivals_title: str = Field(default=HOME_CONTENT_DEFAULTS['home_arrivals_title'], max_length=100)
    home_arrivals_description: str = Field(default=HOME_CONTENT_DEFAULTS['home_arrivals_description'], max_length=300)
    home_arrivals_cta: str = Field(default=HOME_CONTENT_DEFAULTS['home_arrivals_cta'], max_length=80)
    home_editorial_kicker: str = Field(default=HOME_CONTENT_DEFAULTS['home_editorial_kicker'], max_length=100)
    home_editorial_title: str = Field(default=HOME_CONTENT_DEFAULTS['home_editorial_title'], max_length=100)
    home_editorial_emphasis: str = Field(default=HOME_CONTENT_DEFAULTS['home_editorial_emphasis'], max_length=100)
    home_editorial_description: str = Field(default=HOME_CONTENT_DEFAULTS['home_editorial_description'], max_length=500)
    home_editorial_cta: str = Field(default=HOME_CONTENT_DEFAULTS['home_editorial_cta'], max_length=80)
    home_editorial_image_kickers: list[str] = Field(default_factory=lambda: list(HOME_CONTENT_DEFAULTS['home_editorial_image_kickers']), min_length=2, max_length=2)
    home_editorial_image_titles: list[str] = Field(default_factory=lambda: list(HOME_CONTENT_DEFAULTS['home_editorial_image_titles']), min_length=2, max_length=2)
    home_editorial_image_alts: list[str] = Field(default_factory=lambda: list(HOME_CONTENT_DEFAULTS['home_editorial_image_alts']), min_length=2, max_length=2)
    home_sale_kicker: str = Field(default=HOME_CONTENT_DEFAULTS['home_sale_kicker'], max_length=100)
    home_sale_title: str = Field(default=HOME_CONTENT_DEFAULTS['home_sale_title'], max_length=100)
    home_sale_emphasis: str = Field(default=HOME_CONTENT_DEFAULTS['home_sale_emphasis'], max_length=100)
    home_sale_cta: str = Field(default=HOME_CONTENT_DEFAULTS['home_sale_cta'], max_length=80)
    home_sale_description: str = Field(default=HOME_CONTENT_DEFAULTS['home_sale_description'], max_length=300)
    home_sale_product_cta: str = Field(default=HOME_CONTENT_DEFAULTS['home_sale_product_cta'], max_length=80)
    home_manifesto_kicker: str = Field(default=HOME_CONTENT_DEFAULTS['home_manifesto_kicker'], max_length=100)
    home_manifesto_title: str = Field(default=HOME_CONTENT_DEFAULTS['home_manifesto_title'], max_length=100)
    home_manifesto_emphasis: str = Field(default=HOME_CONTENT_DEFAULTS['home_manifesto_emphasis'], max_length=100)
    home_manifesto_description: str = Field(default=HOME_CONTENT_DEFAULTS['home_manifesto_description'], max_length=500)
    home_manifesto_cta: str = Field(default=HOME_CONTENT_DEFAULTS['home_manifesto_cta'], max_length=80)
    home_promise_1_title: str = Field(default=HOME_CONTENT_DEFAULTS['home_promise_1_title'], max_length=100)
    home_promise_1_description: str = Field(default=HOME_CONTENT_DEFAULTS['home_promise_1_description'], max_length=160)
    home_promise_2_title: str = Field(default=HOME_CONTENT_DEFAULTS['home_promise_2_title'], max_length=100)
    home_promise_2_description: str = Field(default=HOME_CONTENT_DEFAULTS['home_promise_2_description'], max_length=160)
    home_promise_3_title: str = Field(default=HOME_CONTENT_DEFAULTS['home_promise_3_title'], max_length=100)
    home_promise_3_description: str = Field(default=HOME_CONTENT_DEFAULTS['home_promise_3_description'], max_length=160)
    home_show_ticker: bool = True
    home_show_categories: bool = True
    home_show_arrivals: bool = True
    home_show_editorial: bool = True
    home_show_sales: bool = True
    home_show_manifesto: bool = True
    home_show_promises: bool = True
    header_motto: str = Field(default=HOME_CONTENT_DEFAULTS['header_motto'], max_length=120)
    header_sale_cta: str = Field(default=HOME_CONTENT_DEFAULTS['header_sale_cta'], max_length=80)
    footer_cta_kicker: str = Field(default=HOME_CONTENT_DEFAULTS['footer_cta_kicker'], max_length=100)
    footer_cta_title: str = Field(default=HOME_CONTENT_DEFAULTS['footer_cta_title'], max_length=100)
    footer_cta_emphasis: str = Field(default=HOME_CONTENT_DEFAULTS['footer_cta_emphasis'], max_length=100)
    footer_cta_button: str = Field(default=HOME_CONTENT_DEFAULTS['footer_cta_button'], max_length=80)
    footer_marquee: str = Field(default=HOME_CONTENT_DEFAULTS['footer_marquee'], max_length=120)
    footer_products_heading: str = Field(default=HOME_CONTENT_DEFAULTS['footer_products_heading'], max_length=80)
    footer_guide_heading: str = Field(default=HOME_CONTENT_DEFAULTS['footer_guide_heading'], max_length=80)
    footer_contact_heading: str = Field(default=HOME_CONTENT_DEFAULTS['footer_contact_heading'], max_length=80)
    footer_copyright_label: str = Field(default=HOME_CONTENT_DEFAULTS['footer_copyright_label'], max_length=100)
    enamad_url: str = Field(default=HOME_CONTENT_DEFAULTS['enamad_url'], max_length=500)

    @field_validator('enamad_url', mode='before')
    @classmethod
    def normalize_enamad_url(cls, value):
        if not isinstance(value, str):
            return value
        value = value.strip().replace(r'\<', '<').replace(r'\:', ':')
        if not value:
            return ''
        if len(value) > 4000:
            raise ValueError('کد اینماد باید حداکثر ۴۰۰۰ کاراکتر باشد')
        if value.startswith('<'):
            parser = EnamadEmbedParser()
            parser.feed(value)
            parser.close()
            value = (parser.href or '').strip()

        match = re.fullmatch(
            r'https://trustseal\.enamad\.ir(?:/(?:logo\.aspx)?)?\?([^\s#]+)',
            value.replace('&amp;', '&'),
            re.IGNORECASE | re.ASCII,
        )
        params = {key.lower(): part for key, part in parse_qsl(match[1])} if match else {}
        badge_id = params.get('id', '')
        code = params.get('code', '')
        if not re.fullmatch(r'[0-9]+', badge_id) or not code.strip():
            raise ValueError('کد HTML یا لینک رسمی اینماد را با شناسه (id) و کد (Code) وارد کنید')

        query = urlencode({'id': badge_id, 'Code': code})
        return f'https://trustseal.enamad.ir/?{query}'

    @field_validator('hero_image')
    @classmethod
    def safe_image(cls, v): return CategoryInput.safe_image(v)

    @field_validator('logo')
    @classmethod
    def safe_logo(cls, v):
        if v.startswith('/brand/') and re.fullmatch(r'/brand/[a-zA-Z0-9_.-]+', v): return v
        return CategoryInput.safe_image(v)

    @field_validator('editorial_images')
    @classmethod
    def safe_images(cls, v): return [CategoryInput.safe_image(x) for x in v]

    @field_validator('home_category_ids')
    @classmethod
    def unique_home_categories(cls, ids):
        if ids is not None and len(ids) != len(set(ids)):
            raise ValueError('دسته‌بندی‌های صفحهٔ اصلی باید یکتا باشند')
        return ids

    @field_validator('home_editorial_image_kickers', 'home_editorial_image_titles', 'home_editorial_image_alts', mode='before')
    @classmethod
    def bounded_editorial_text(cls, values):
        if not isinstance(values, list) or len(values) != 2 or any(not isinstance(value, str) or len(value) > 120 for value in values):
            raise ValueError('متن تصاویر صفحه اصلی معتبر نیست')
        return [value.strip() for value in values]

    @field_validator('instagram')
    @classmethod
    def validate_instagram_url(cls, value):
        value = value.strip()
        if value and not re.fullmatch(r'https://(?:www\.)?instagram\.com/[^\s\\]*', value, re.IGNORECASE | re.ASCII):
            raise ValueError('آدرس اینستاگرام معتبر نیست')
        return value

    @field_validator('contact_heading', 'contact_intro', 'support_email', 'working_hours', 'map_url', mode='before')
    @classmethod
    def trim_contact_fields(cls, value): return value.strip() if isinstance(value, str) else value

    @field_validator('support_email')
    @classmethod
    def valid_support_email(cls, value):
        if value and not re.fullmatch(r'[^@\s]+@[^@\s]+\.[^@\s]+', value): raise ValueError('ایمیل پشتیبانی معتبر نیست')
        return value.lower()

    @field_validator('map_url')
    @classmethod
    def safe_map_url(cls, value):
        if value and (not re.match(r'^https://[^/\s]+(?:/[^\s]*)?$', value) or '\\' in value): raise ValueError('لینک نقشه باید با https شروع شود')
        return value

    @model_validator(mode='after')
    def complete_map_location(self):
        if (self.map_latitude is None) != (self.map_longitude is None):
            raise ValueError('طول و عرض جغرافیایی باید با هم ثبت شوند')
        return self


class AboutTeamMember(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    role: str = Field(default='', max_length=120)
    bio: str = Field(default='', max_length=500)
    image_url: str = Field(default='', max_length=250)

    @field_validator('name', 'role', 'bio', mode='before')
    @classmethod
    def trim_member_text(cls, value): return value.strip() if isinstance(value, str) else value

    @field_validator('image_url')
    @classmethod
    def safe_member_image(cls, value): return CategoryInput.safe_image(value)


class AboutSectionConfig(BaseModel):
    title: str = Field(default='', max_length=150)
    body: str = Field(default='', max_length=10000)
    image_url: str = Field(default='', max_length=250)
    caption: str = Field(default='', max_length=300)
    members: list[AboutTeamMember] = Field(default_factory=list, max_length=30)

    @field_validator('title', 'body', 'caption', mode='before')
    @classmethod
    def trim_section_text(cls, value): return value.strip() if isinstance(value, str) else value

    @field_validator('image_url')
    @classmethod
    def safe_section_image(cls, value): return CategoryInput.safe_image(value)


class AboutSectionInput(BaseModel):
    type: Literal['text', 'image', 'team_members', 'statistics'] = 'text'
    label: str = Field(default='', max_length=120)
    is_active: bool = True
    config: AboutSectionConfig = Field(default_factory=AboutSectionConfig)

    @field_validator('label', mode='before')
    @classmethod
    def trim_section_label(cls, value): return value.strip() if isinstance(value, str) else value

    @model_validator(mode='after')
    def valid_section_content(self):
        if self.type == 'text' and not (self.config.title or self.config.body):
            raise ValueError('بخش متنی باید عنوان یا متن داشته باشد')
        if self.type == 'image' and not self.config.image_url:
            raise ValueError('برای بخش تصویری، تصویر انتخاب کنید')
        if self.type == 'team_members' and not self.config.members:
            raise ValueError('حداقل یک عضو برای بخش تیم وارد کنید')
        return self


class AboutSectionReorder(BaseModel):
    ordered_ids: list[str] = Field(max_length=500)


class AboutSectionFooterInput(BaseModel):
    show_in_footer: bool


class ContactMessageInput(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    email: str = Field(default='', max_length=254)
    phone: str = Field(default='', max_length=40)
    subject: str = Field(default='', max_length=200)
    message: str = Field(min_length=10, max_length=4000)

    @field_validator('name', 'email', 'phone', 'subject', 'message', mode='before')
    @classmethod
    def trim_message_fields(cls, value): return value.strip() if isinstance(value, str) else value

    @field_validator('email')
    @classmethod
    def valid_contact_email(cls, value):
        if value and not re.fullmatch(r'[^@\s]+@[^@\s]+\.[^@\s]+', value): raise ValueError('ایمیل معتبر نیست')
        return value.lower()

    @model_validator(mode='after')
    def require_contact(self):
        if not (self.email or self.phone): raise ValueError('ایمیل یا شماره تماس را وارد کنید')
        if len(self.message) < 10: raise ValueError('پیام باید دست‌کم ۱۰ نویسه باشد')
        return self


class ContactMessageStatusInput(BaseModel):
    status: Literal['new', 'read', 'replied']
    admin_note: str = Field(default='', max_length=2000)
    revision: int | None = Field(default=None, ge=0, le=MAX_STORED_INTEGER)

    @field_validator('admin_note', mode='before')
    @classmethod
    def trim_admin_note(cls, value): return value.strip() if isinstance(value, str) else value


class OrderUpdate(BaseModel):
    status: Literal['processing', 'shipped', 'delivered', 'cancelled']
    tracking_code: str = Field(default='', max_length=100)

    @field_validator('tracking_code')
    @classmethod
    def normalize_tracking_code(cls, value):
        return value.strip().translate(_DIGIT_TRANSLATION)


class ProfileInput(BaseModel):
    name: str = Field(min_length=2, max_length=100)

    @field_validator('name', mode='before')
    @classmethod
    def trim_name(cls, value):
        return value.strip() if isinstance(value, str) else value


class AdminCustomerUpdate(BaseModel):
    model_config = {'extra': 'forbid'}
    name: str | None = Field(None, min_length=2, max_length=100)
    phone: str | None = Field(None, pattern=r'^09[0-9]{9}$')
    email: str | None = Field(None, max_length=254)
    username: str | None = Field(None, max_length=32)

    @field_validator('name', 'email', 'username', mode='before')
    @classmethod
    def trim_text(cls, value):
        return value.strip() if isinstance(value, str) else value

    @field_validator('phone', mode='before')
    @classmethod
    def clean_phone(cls, value):
        return normalize_mobile(value) if isinstance(value, str) else value

    @field_validator('email')
    @classmethod
    def clean_email(cls, value):
        return normalize_email(value) if value is not None else None

    @field_validator('username')
    @classmethod
    def clean_username(cls, value):
        return normalize_username(value) if value is not None else None


class ShipmentReportInput(BaseModel):
    title: str = Field(min_length=3, max_length=120)
    date: str = Field(pattern=r'^\d{4}-\d{2}-\d{2}$')
    media_id: str = Field(pattern=r'^[a-f0-9-]{36}$')
    published: bool = False

    @field_validator('title', mode='before')
    @classmethod
    def trim_title(cls, value):
        return value.strip() if isinstance(value, str) else value

    @field_validator('date')
    @classmethod
    def valid_date(cls, value):
        from datetime import date
        date.fromisoformat(value)
        return value


class TicketInput(BaseModel):
    kind: Literal['question', 'order'] = 'question'
    subject: str = Field(min_length=3, max_length=120)
    message: str = Field(min_length=10, max_length=4000)
    order_id: str = Field(default='', max_length=80)

    @field_validator('subject','message',mode='before')
    @classmethod
    def trim(cls,value):return value.strip() if isinstance(value,str) else value


class TicketReply(BaseModel):
    message: str = Field(min_length=2, max_length=4000)

    @field_validator('message',mode='before')
    @classmethod
    def trim(cls,value):return value.strip() if isinstance(value,str) else value


class TicketStatus(BaseModel):
    status: Literal['open','closed']


class ReviewInput(BaseModel):
    rating: int = Field(ge=1, le=5)
    message: str = Field(min_length=10, max_length=2000)

    @field_validator('message',mode='before')
    @classmethod
    def trim(cls,value):return value.strip() if isinstance(value,str) else value


class ReviewStatus(BaseModel):
    status: Literal['approved','rejected']
    revision: int = Field(ge=1)
