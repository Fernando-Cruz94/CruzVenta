# Changelog

## Unreleased (0.0.2)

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
