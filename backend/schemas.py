import re
from typing import Literal
from pydantic import AliasChoices, BaseModel, Field, field_validator, model_validator
from .identity import normalize_email, normalize_username

_DIGIT_TRANSLATION = str.maketrans('۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩', '01234567890123456789')


class Phone(BaseModel):
    phone: str = Field(min_length=10, max_length=32)

    @field_validator('phone')
    @classmethod
    def normalize_phone(cls, v):
        v = v.translate(_DIGIT_TRANSLATION).replace(' ', '').replace('-', '')
        if v.startswith('+98'): v = '0' + v[3:]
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


MAX_UNIT_STOCK = 100000
_PRODUCT_IMAGE_RE = re.compile(r'/(?:media/[a-zA-Z0-9_.-]+|api/media/[a-f0-9-]+/content)')


class ProductInput(BaseModel):
    revision: int | None = Field(default=None, ge=0)
    name: str = Field(min_length=2, max_length=180)
    slug: str = Field(min_length=2, max_length=200, pattern=r'^[\w-]+$')
    sku: str = Field(min_length=1, max_length=80)
    category_id: str = Field(min_length=1, max_length=80)
    price: int = Field(strict=True, gt=0, le=1000000000)
    compare_price: int = Field(default=0, strict=True, ge=0, le=1000000000)
    stock: int = Field(strict=True, ge=0, le=MAX_UNIT_STOCK)
    weight_mg: int = Field(strict=True, gt=0, le=100000000)
    karat: int = Field(strict=True, ge=1, le=24)
    size: str = Field(default='', max_length=100)
    images: list[str] = Field(default_factory=list, max_length=12)
    description: str = Field(default='', max_length=20000)
    size_guide: str = Field(default='', max_length=5000)
    active: bool = True
    featured: bool = False

    @field_validator('images')
    @classmethod
    def safe_images(cls, values):
        if any(not _PRODUCT_IMAGE_RE.fullmatch(value) for value in values):
            raise ValueError('از کتابخانه رسانه تصویر انتخاب کنید')
        return values

    @model_validator(mode='after')
    def validate_pricing(self):
        if self.compare_price and self.compare_price <= self.price:
            raise ValueError('قیمت قبل از تخفیف باید بیشتر از قیمت هر قطعه باشد')
        return self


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

    @field_validator('phone', 'postal_code', mode='before')
    @classmethod
    def normalize_digits(cls, value):
        return str(value).translate(_DIGIT_TRANSLATION).strip()


class CartItem(BaseModel):
    model_config = {'extra': 'forbid'}

    product_id: str = Field(min_length=1, max_length=80)
    quantity: int = Field(strict=True, ge=1, le=MAX_UNIT_STOCK)


class QuoteInput(BaseModel):
    items: list[CartItem] = Field(min_length=1, max_length=30)
    coupon: str = Field(default='', max_length=50)


class CheckoutInput(QuoteInput):
    address: Address
    note: str = Field(default='', max_length=1000)
    idempotency_key: str = Field(min_length=16, max_length=80, pattern=r'^[\w-]+$')
    save_address: bool = False
    expected_total: int = Field(strict=True, ge=0)


class CouponInput(BaseModel):
    code: str = Field(min_length=3, max_length=30, pattern=r'^[A-Za-z0-9_-]+$')
    percent: int = Field(ge=1, le=90)
    min_total: int = Field(default=0, ge=0)
    max_discount: int = Field(default=1000000, gt=0)
    usage_limit: int = Field(default=100, gt=0)
    active: bool = True
    expires_at: str | None = None

    @field_validator('code')
    @classmethod
    def uppercase(cls, v): return v.upper()


HOME_CONTENT_DEFAULTS = {
    'home_hero_kicker': 'گالری زرین',
    'home_hero_title': 'طلایی برای',
    'home_hero_emphasis': 'لحظه\u200cهای شما',
    'home_hero_description': 'زیورآلات طلا با وزن، عیار و قیمت مشخص. طرحی را انتخاب کنید که دوست دارید همیشه همراهتان باشد.',
    'home_hero_primary_cta': 'مشاهدهٔ زیورآلات',
    'home_hero_secondary_cta': 'راهنمای خرید',
    'home_hero_index': 'ZARRIN',
    'home_hero_note_title': 'زیورآلات',
    'home_hero_note_subtitle': 'گالری زرین',
    'home_hero_image_alt': 'انگشتر و آویز طلا روی مخمل شرابی',
    'home_ticker': 'گالری زرین',
    'home_categories_kicker': '',
    'home_categories_title': 'دسته\u200cبندی زیورآلات',
    'home_categories_emphasis': '',
    'home_categories_cta': 'دیدن همهٔ زیورآلات',
    'home_arrivals_kicker': '',
    'home_arrivals_title': 'منتخب گالری',
    'home_arrivals_description': '',
    'home_arrivals_cta': 'دیدن همهٔ مدل\u200cها',
    'home_editorial_kicker': '',
    'home_editorial_title': 'راهنمای انتخاب زیورآلات',
    'home_editorial_emphasis': '',
    'home_editorial_description': '',
    'home_editorial_cta': 'دیدن راهنمای خرید',
    'home_editorial_image_kickers': ['گردنبند', 'انگشتر'],
    'home_editorial_image_titles': ['گردنبند و آویز', 'انگشترهای طلا'],
    'home_editorial_image_alts': ['گردنبند طلا', 'انگشتر طلا'],
    'home_sale_kicker': '',
    'home_sale_title': 'پیشنهادهای گالری',
    'home_sale_emphasis': '',
    'home_sale_cta': 'همهٔ پیشنهادها',
    'home_sale_description': '',
    'home_sale_product_cta': 'مشاهدهٔ محصول',
    'home_manifesto_kicker': '',
    'home_manifesto_title': 'راهنمای انتخاب اندازه',
    'home_manifesto_emphasis': '',
    'home_manifesto_description': 'برای پرسش دربارهٔ اندازه، وزن یا انتخاب هدیه با گالری تماس بگیرید.',
    'home_manifesto_cta': 'تماس با گالری',
    'home_promise_1_title': 'مشخصات هر قطعه',
    'home_promise_1_description': 'وزن و عیار در صفحهٔ محصول',
    'home_promise_2_title': 'پرداخت اینترنتی',
    'home_promise_2_description': 'مشاهدهٔ مبلغ نهایی پیش از پرداخت',
    'home_promise_3_title': 'راهنمای خرید',
    'home_promise_3_description': 'تماس با گالری',
    'home_show_ticker': False,
    'home_show_categories': True,
    'home_show_arrivals': True,
    'home_show_editorial': False,
    'home_show_sales': True,
    'home_show_manifesto': False,
    'home_show_promises': True,
    'header_motto': 'زیورآلات طلا',
    'header_sale_cta': 'دیدن تخفیف\u200cها',
    'footer_cta_kicker': '',
    'footer_cta_title': 'گالری زرین',
    'footer_cta_emphasis': '',
    'footer_cta_button': 'مشاهدهٔ زیورآلات',
    'footer_marquee': 'زرین',
    'footer_products_heading': 'محصولات',
    'footer_guide_heading': 'راهنمای خرید',
    'footer_contact_heading': 'ارتباط با ما',
    'footer_copyright_label': 'گالری زرین',
}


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
    contact_heading: str = Field(default='ارتباط با گالری زرین', max_length=120)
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

    @field_validator('home_editorial_image_kickers', 'home_editorial_image_titles', 'home_editorial_image_alts', mode='before')
    @classmethod
    def bounded_editorial_text(cls, values):
        if not isinstance(values, list) or len(values) != 2 or any(not isinstance(value, str) or len(value) > 120 for value in values):
            raise ValueError('متن تصاویر صفحه اصلی معتبر نیست')
        return [value.strip() for value in values]

    @field_validator('instagram')
    @classmethod
    def safe_link(cls, v):
        if v and not v.startswith('https://instagram.com/'): raise ValueError('آدرس اینستاگرام معتبر نیست')
        return v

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
