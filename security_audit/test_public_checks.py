from email.message import Message
import socket
import ssl
import unittest
from unittest.mock import MagicMock, patch

from security_audit.public_checks import inspect_public_domain, public_addresses, public_domain


class PublicAuditTests(unittest.TestCase):
    def test_domain_input_accepts_idna_and_rejects_urls_and_literals(self):
        self.assertEqual(public_domain(" 例子.测试. "), "xn--fsqu00a.xn--0zwm56d")
        for value in ("localhost", "https://example.org", "example.org:443", "example.org/path",
                      "127.0.0.1", "::1", "user@example.org"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                public_domain(value)

    @patch("security_audit.public_checks.socket.getaddrinfo")
    def test_rejects_dns_results_with_nonpublic_addresses(self, resolve):
        for address in ("127.0.0.1", "192.168.0.1", "169.254.169.254", "::1", "::ffff:127.0.0.1",
                        "64:ff9b::7f00:1"):
            with self.subTest(address=address), self.assertRaises(ValueError):
                resolve.return_value = [
                    (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 443)),
                    (socket.AF_INET, socket.SOCK_STREAM, 6, "", (address, 443)),
                ]
                public_addresses("example.org")

    @patch("security_audit.public_checks.PinnedHTTPSConnection")
    @patch("security_audit.public_checks.public_addresses", return_value=["93.184.216.34"])
    def test_homepage_headers_and_redirects(self, resolve, factory):
        for status in (200, 302):
            with self.subTest(status=status):
                connection = factory.return_value
                connection.request.reset_mock()
                connection.sock.getpeercert.return_value = {"notAfter": "Dec 10 00:00:00 2099 GMT"}
                response = MagicMock()
                response.status = status
                headers = Message()
                headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
                headers["X-Content-Type-Options"] = "nosniff"
                headers["Location"] = "http://127.0.0.1/"
                response.getheader.side_effect = headers.get
                connection.getresponse.return_value.__enter__.return_value = response
                results = {row.rule: row.status for row in inspect_public_domain("example.org")}
                factory.assert_called_with("example.org", "93.184.216.34")
                connection.request.assert_called_once_with(
                    "HEAD", "/", headers={"Connection": "close", "User-Agent": "CampusAudit/1.0"})
                response.read.assert_not_called()
                self.assertEqual(results["public-tls"], "PASS")
                self.assertEqual(results["public-hsts"], "PASS" if status == 200 else "SKIP")
                self.assertEqual(results["public-csp"], "WARN" if status == 200 else "SKIP")
                self.assertEqual(results["public-homepage"], "PASS" if status == 200 else "WARN")

    @patch("security_audit.public_checks.PinnedHTTPSConnection")
    @patch("security_audit.public_checks.public_addresses", return_value=["93.184.216.34"])
    def test_invalid_certificate_stops_before_http_request(self, resolve, factory):
        connection = factory.return_value
        connection.connect.side_effect = ssl.SSLCertVerificationError()
        results = {row.rule: row.status for row in inspect_public_domain("example.org")}
        self.assertEqual(results["public-tls"], "FAIL")
        self.assertEqual(results["public-homepage"], "SKIP")
        connection.request.assert_not_called()


if __name__ == "__main__":
    unittest.main()
