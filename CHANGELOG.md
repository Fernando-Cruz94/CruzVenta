# Changelog

## Unreleased (0.0.4)

### Added
- Promotions that apply by themselves: money or a percentage off products or a category, 2 for 1 and similar, buy this and get that, and a discount on the total. Each one can have dates and days of the week.
- The sale says when a little more would complete a promotion.
- Price lists, such as wholesale, with a general percentage or a price written for each product and presentation. A customer can have one, or it can be chosen in the sale.
- Prices by quantity.
- Each product gets only one special price: the best one for the customer. The ticket and the finished sale say which one.
- Promotions and other prices can be hidden, like the other parts of the program.
- Variants: sizes, colors or any other options of a product, each with its price, code and stock, shown as one product in the lists.
- Combos: several products with one price. Selling one takes what it has inside out of the stock, and a return gives back exactly that.
- Expiry dates for what arrives, with a warning on the start screen and while selling. What expires first goes out first, and what expired can be taken out as waste.
- Labels with bar codes, in three sizes, for an ordinary printer. Products without a code can get one.
- Catalog as a PDF with photos and prices, to share or print.
- Expiry dates, variants and combos, and labels and catalog can be hidden.
- Quotes, orders and layaways: a sale can be kept for later with its prices. Orders and layaways set the products aside and receive payments in advance, and the products are delivered when they are completely paid.
- Each one can be shared as an image or a PDF, with the payments and what is left.
- The start screen says which orders have to be delivered and which layaways are past their last day.
- The count of the drawer shows the payments received in advance and the ones given back.
- Points for customers: what earns one and what it is worth are decided by the shop. They can be used to pay less, and returns correct them.
- What is set aside is shown apart in the stock and is not offered for sale.

### Fixed
- A message on screen no longer blocks the button under it.

## 0.0.3

### Added
- Suppliers, with what was bought from each one and what is owed.
- Purchases with several products, by box or unit, in either currency. They raise the stock and update the cost, and an unfinished one survives a power cut.
- Expenses with a category, also from the money out screen of the drawer. Expenses written down before are kept.
- Accounts payable: pay all, a part or later, from the drawer or elsewhere, with a due date and a warning on the start screen.
- A notice when a cost goes up, with the price that would keep the profit. Nothing changes without confirmation.
- Monthly reminders for expenses that repeat.
- Supplier comparison for each product.
- Real profit in the reports: sales minus cost, expenses, waste and own use.
- Purchases, expenses and payments can be undone, never erased.
- Customers with phone, notes and everything they bought. Choosing one while selling is optional.
- A note on the sale that only the business sees. The name of the customer is on the ticket.
- Sales by customer in the reports.
- Sales, purchases and expenses, products and customers can be exported to Excel, with numbers that can be added up.
- Products can be imported from Excel: a template, a preview with new prices and rows to fix, and a safety copy before saving. Everything is saved or nothing is.
- Logo of the business in the menu, on the PIN screen and on the ticket.
- Eight main colors, all readable in the light and dark themes.
- Parts of the program that a business does not use can be hidden: stock, purchases and expenses, customers, card and transfer, and Excel. Their data is kept.
- Templates to start with: the country suggests the currencies and the sales tax, and the kind of shop adds categories. Everything can be changed later.
- The language can be chosen on the first screen.

### Fixed
- On Android, opening the app while the system restarts it after an update could show that the data could not be opened. It now waits and tries again.

## 0.0.2

### Added
- Stock for the products you choose. Every sale takes it out in the same step, and a product that ran out can still be sold.
- Presentations: a box, a unit or half a pound of the same product, each with its price and code, all from one stock.
- Units of weight and measure, and quantities with decimals for them.
- Goods arrived, own use, waste with a reason, and corrections. Every movement stays in the history of the product.
- A minimum for each product and a list of what is running out.
- Guided stock count, of the whole shop or one category, that can be paused while the shop keeps selling.
- The camera reads bar codes offline when selling, adding products, receiving goods and counting.
- An unknown code opens a new product with the code already filled in.
- Optional PIN: an owner and cashiers, each with a name and what they can do. Without it everything works as before.
- An owner can allow one action on the spot by writing the PIN, and the log says who allowed it.
- Switching person keeps the open sales. The program locks by itself after a time without use.
- A recovery code, written on paper, for an owner who forgets the PIN. Wrong attempts make everyone wait.
- Discount on a sale, as money or as a percentage.
- Cancelling a sale and returning part of it, with a reason. The money leaves the drawer, the products go back to the stock, and damaged ones are noted as waste.
- Card and transfer payments, noted with an optional reference, and sales paid in several ways and currencies at once. The program never charges cards or keeps their numbers.
- Refunds to the card or account that paid, with the rest in cash. The cash count shows cards and transfers apart.
- Ticket on screen for every sale, to share from Android, copy as an image on Windows, or save as a PDF. It says that it is not a tax invoice.
- Start screen with the sales and profit of the day and what is running out.
- Reports by day, product, category, payment method and cashier between any dates, with a warning when a cost is missing.
- Activity log: who sold, cancelled, changed a price, moved stock or counted the drawer. It cannot be erased.

## 0.0.1

### Added
- Windows and Android apps that share one interface and one database format.
- Business setup: name, main and second currency, exchange rate, number format and taxes.
- Products with photo, category, code, cost, price and tax, showing what each one earns.
- Search by name or code, ignoring accents, and colored categories.
- Selling: product grid, search, several open sales that survive a power cut, open price items and products created during a sale.
- Cash payments in either currency, with change in the one you choose and optional cash rounding.
- List of finished sales. A finished sale cannot be changed, and it can never be charged twice.
- Cash shifts: opening money, money in and out, currency exchange, and a blind count of bills and coins in both currencies.
- A reminder when a shift was left open since another day.
- Backups: a verified copy every day and after each closed shift, a copy to a USB drive or folder, and guided recovery that also works between Windows and Android.
- A recovery screen when the data cannot be opened. The damaged file is kept.
- Installers for Windows and Android.
- Automatic verified copy of the data before an upgrade on Android too.
- Light and dark themes, Spanish and English.
- User manual pages for installing, selling, cash, products, backups and settings.
