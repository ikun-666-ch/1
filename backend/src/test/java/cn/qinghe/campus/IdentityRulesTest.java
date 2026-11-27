package cn.qinghe.campus;

import cn.qinghe.campus.api.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.data.redis.RedisConnectionFailureException;
import org.springframework.jdbc.core.JdbcTemplate;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class IdentityRulesTest {
    @Test void studentMaskPreservesZeros(){assertEquals("0000******0001",Security.mask("00000000000001"));assertThrows(IllegalArgumentException.class,()->Security.mask("12345"));}
    @Test void tokenIsRandomAndOnlyDigestStoredByContract(){assertNotEquals(Security.token(),Security.token());assertEquals(64,Security.hash(Security.token()).length());}
    @Test void disabledMockLoginFailsBeforeDatabaseAccess(){var db=mock(JdbcTemplate.class);var cache=new AggregateCache(mock(StringRedisTemplate.class),new ObjectMapper(),"memory",15);var service=new IdentityService(db,cache,mock(cn.qinghe.campus.wallet.WalletService.class),null,false,"",3600,"jdbc:mysql://localhost/test");var error=assertThrows(ApiException.class,()->service.login(new Inputs.Login("mock-code",null)));assertEquals(503,error.status);verifyNoInteractions(db);}
    @Test void memoryCacheDoesNotReturnSharedMutableValues(){var cache=new AggregateCache(mock(StringRedisTemplate.class),new ObjectMapper(),"memory",15);var original=new LinkedHashMap<String,Object>();original.put("count",1);cache.put("key",original);original.put("count",2);assertEquals(1,cache.get("key").get("count"));cache.get("key").put("count",3);assertEquals(1,cache.get("key").get("count"));}
    @SuppressWarnings("unchecked") @Test void redisFailureIsMissAndNeverBlocksWrites(){var redis=mock(StringRedisTemplate.class);var ops=mock(ValueOperations.class);when(redis.opsForValue()).thenReturn(ops);when(ops.get("key")).thenThrow(new RedisConnectionFailureException("test unavailable"));doThrow(new RedisConnectionFailureException("test unavailable")).when(ops).set(eq("key"),anyString(),any(java.time.Duration.class));var cache=new AggregateCache(redis,new ObjectMapper(),"redis",15);assertNull(cache.get("key"));assertDoesNotThrow(()->cache.put("key",Map.of("count",1)));assertEquals(false,cache.redisAvailable);}
    @Test void numberServiceStaysDisabled(){var provider=new PrivacyNumbers.Disabled();assertThrows(IllegalStateException.class,()->provider.bind("O1","13800000001","13800000002",1));assertThrows(IllegalStateException.class,()->provider.release("none"));}
}
